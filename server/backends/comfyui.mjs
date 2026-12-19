// ComfyUI：进程管理、HTTP 客户端与工作流执行。
//
// ComfyUI 由独立安装或 Comfy Desktop 提供：源码与虚拟环境在同一棵目录下。
// 虚拟环境里的 PyTorch wheel 决定后端是 CUDA、ROCm、XPU、Metal 还是 CPU；
// 启动参数与环境变量按实际后端生成，不再假定 AMD ROCm。
//
// 客户端用 ComfyUI 的标准接口：
//   POST /prompt              提交 API 格式的工作流，返回 prompt_id
//   GET  /history/{prompt_id} 取输出清单
//   GET  /view?filename=…     取图片字节
//   POST /upload/image        上传参考图
//   WS   /ws?clientId=…       采样进度与预览帧

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { hardwareProfile } from "../core/hardware.mjs";
import { TMP_DIR } from "../core/paths.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { loadWorkflow } from "../workflows/index.mjs";
import { COMFYUI_SAMPLERS, COMFYUI_SCHEDULERS } from "../models/sampling-options.mjs";
import { engineHome, findEngine, requireEngine } from "../engines/registry.mjs";
import { IS_WINDOWS } from "../core/platform.mjs";
import { venvLayout } from "../engines/platform.mjs";
import { killTree, portOwnerPid } from "../engines/processes.mjs";
import { sleep } from "../core/util.mjs";
import { waitForServer } from "../engines/readiness.mjs";
import { cleanupComfyFiles, deleteComfyHistory } from "./comfyui-cleanup.mjs";
import { resolveLoraFiles } from "./comfyui-lora.mjs";
import { openComfySocket } from "./comfyui-preview.mjs";
import { buildWorkflow, outputImages } from "./comfyui-workflow.mjs";
import { extensionById } from "../models/comfyui/extensions/catalog.mjs";
import { extensionLaunchEnv } from "../models/comfyui/extensions/runtime.mjs";
import { applyNunchakuCompatibility } from "../models/comfyui/nunchaku-compat.mjs";

export const channel = "comfyui";
export const engineId = "comfyui";

const PORT = findEngine(engineId).port;
const BASE = `http://127.0.0.1:${PORT}`;
const START_TIMEOUT_MS = 120000;
const POLL_INTERVAL_MS = 700;
const WORKFLOW_TIMEOUT_MS = 15 * 60 * 1000;
const CACHE_DIR = path.join(TMP_DIR, "comfyui-cache");
const LOG_FILE = path.join(TMP_DIR, "comfyui.log");

function readLaunchConfig() {
  return runtimeSettings().comfyui;
}

function hasNunchakuPlugin(home) {
  if (home === "" || !existsSync(path.join(home, "custom_nodes"))) {
    return false;
  }
  return [
    "ComfyUI-nunchaku",
    "comfyui-nunchaku",
    "nunchaku_nodes",
    "ComfyUI-nunchaku-rocm",
    "comfyui-nunchaku-rocm",
    "nunchaku_rocm_nodes",
  ].some((name) => existsSync(path.join(home, "custom_nodes", name, "__init__.py")));
}

function launchArgs(backend, home) {
  const args = ["main.py", "--port", String(PORT), "--enable-manager", "--preview-method", "auto"];
  if (hasNunchakuPlugin(home)) {
    // Nunchaku 节点在加载阶段直接读取线性层权重；DynamicVRAM 的惰性权重会使其崩溃。
    args.push("--disable-dynamic-vram");
  }
  const attention = resolvedAttention(backend);
  if (attention === "ck") {
    args.push("--use-ck-attention");
  } else if (attention === "pytorch") {
    args.push("--use-pytorch-cross-attention");
  }
  if (resolvedFast(backend)) {
    args.push("--fast", "fp16_accumulation");
  }
  if (resolvedTriton(backend)) {
    args.push("--enable-triton-backend");
  }
  const asyncOffload = resolvedAsyncOffload(backend);
  if (asyncOffload !== null) {
    args.push("--async-offload", String(asyncOffload));
  }
  return args;
}

function launchEnv(backend, home) {
  const directories = [CACHE_DIR, path.join(CACHE_DIR, "triton")];
  if (backend === "rocm") {
    directories.push(path.join(CACHE_DIR, "miopen"), path.join(CACHE_DIR, "comgr"));
  }
  for (const directory of directories) {
    mkdirSync(directory, { recursive: true });
  }
  const env = {
    ...process.env,
    TRITON_CACHE_DIR: path.join(CACHE_DIR, "triton"),
  };
  if (backend === "rocm") {
    env.TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL = "1";
    env.MIOPEN_USER_DB_PATH = path.join(CACHE_DIR, "miopen");
    env.MIOPEN_CUSTOM_CACHE_DIR = path.join(CACHE_DIR, "miopen");
    env.AMD_COMGR_CACHE_DIR = path.join(CACHE_DIR, "comgr");
  } else if (backend === "mps") {
    env.PYTORCH_ENABLE_MPS_FALLBACK = "1";
  }
  const migraphx = extensionById("migraphx");
  const migraphxInstalled = process.platform === "linux"
    && backend === "rocm"
    && home !== ""
    && existsSync(path.join(home, "custom_nodes", migraphx.target, "__init__.py"));
  return extensionLaunchEnv(env, {
    backend,
    platform: process.platform,
    migraphxInstalled,
  });
}

export function accelerationProfile() {
  const home = engineHome(engineId);
  const backend = displayBackend(home);
  const config = readLaunchConfig();
  return {
    backend,
    backendSource: backendOverride() !== null ? "override" : backendCache.has(home) ? "detected" : "hardware",
    backendLabel: BACKEND_LABELS[backend] ?? BACKEND_LABELS.unknown,
    vendor: BACKEND_VENDORS[backend] ?? "unknown",
    attention: resolvedAttention(backend),
    fast: resolvedFast(backend),
    triton: resolvedTriton(backend),
    asyncOffload: resolvedAsyncOffload(backend),
    easyCache: config.easyCache,
    log: LOG_FILE,
    cache: CACHE_DIR,
  };
}

let serverProcess = null;
let loadedPresetId = null;

async function probe() {
  try {
    const response = await fetch(`${BASE}/system_stats`, {
      signal: AbortSignal.timeout(2000),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export function pythonExecutable(home) {
  const candidates = IS_WINDOWS
    ? [venvLayout(path.join(home, ".venv")).python, path.join(home, "python_embeded", "python.exe")]
    : [venvLayout(path.join(home, ".venv")).python, venvLayout(path.join(home, "venv")).python];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return IS_WINDOWS ? "python" : "python3";
}

const BACKEND_LABELS = {
  cuda: "NVIDIA CUDA",
  rocm: "AMD ROCm",
  xpu: "Intel XPU",
  mps: "Apple Metal",
  cpu: "CPU",
  unknown: "未检测",
};
const BACKEND_VENDORS = {
  cuda: "nvidia",
  rocm: "amd",
  xpu: "intel",
  mps: "apple",
  cpu: "unknown",
  unknown: "unknown",
};
const backendCache = new Map();

function hardwareBackend() {
  const hardware = hardwareProfile();
  if (hardware.vendor === "nvidia") {
    return "cuda";
  }
  if (hardware.vendor === "amd") {
    return "rocm";
  }
  if (hardware.vendor === "intel") {
    return "xpu";
  }
  if (hardware.vendor === "apple") {
    return "mps";
  }
  return "unknown";
}

function displayBackend(home) {
  const override = backendOverride();
  if (override !== null) {
    return override;
  }
  return backendCache.get(home) ?? hardwareBackend();
}

function backendOverride() {
  const value = runtimeSettings().comfyui.backend;
  return value !== "auto" && Object.hasOwn(BACKEND_LABELS, value) ? value : null;
}

// ComfyUI 实际安装的 PyTorch 决定加速后端；系统里同时有核显与独显时，
// 这个结果比按显卡名称猜测更可靠。探测失败时按未知处理，不阻断启动。
function torchBackend(home) {
  const override = backendOverride();
  if (override !== null) {
    return override;
  }
  if (backendCache.has(home)) {
    return backendCache.get(home);
  }
  if (!existsSync(home)) {
    backendCache.set(home, "unknown");
    return "unknown";
  }
  const script = [
    "import json",
    "try:",
    "    import torch",
    "    print(json.dumps({",
    "        'cuda': torch.version.cuda or '',",
    "        'rocm': getattr(torch.version, 'hip', None) or '',",
    "        'xpu': bool(getattr(torch, 'xpu', None) and torch.xpu.is_available()),",
    "        'mps': bool(getattr(getattr(torch, 'backends', None), 'mps', None) and torch.backends.mps.is_available()),",
    "    }))",
    "except Exception:",
    "    print(json.dumps({}))",
  ].join("\n");
  const result = spawnSync(pythonExecutable(home), ["-c", script], {
    cwd: home,
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  let payload = {};
  if (result.status === 0 && typeof result.stdout === "string") {
    const line = result.stdout.trim().split(/\r?\n/).filter((item) => item !== "").pop();
    if (line !== undefined) {
      try {
        payload = JSON.parse(line);
      } catch {
        payload = {};
      }
    }
  }
  const imported = Object.keys(payload).length > 0;
  const backend = payload.rocm !== "" && payload.rocm !== undefined
    ? "rocm"
    : payload.cuda !== "" && payload.cuda !== undefined
      ? "cuda"
      : payload.xpu === true
        ? "xpu"
        : payload.mps === true
          ? "mps"
          : imported && result.status === 0
            ? "cpu"
            : "unknown";
  backendCache.set(home, backend);
  return backend;
}

function resolvedAttention(backend) {
  const config = readLaunchConfig();
  if (config.attention === "ck") {
    return backend === "cuda" || backend === "rocm" ? "ck" : "auto";
  }
  return config.attention === "pytorch" ? "pytorch" : "auto";
}

function resolvedFast(backend) {
  return readLaunchConfig().fast && (backend === "cuda" || backend === "rocm");
}

function resolvedTriton(backend) {
  return readLaunchConfig().triton && (backend === "cuda" || backend === "rocm");
}

function resolvedAsyncOffload(backend) {
  return backend === "rocm" ? readLaunchConfig().asyncOffload : null;
}

export async function ensure(context = null) {
  requireEngine(engineId);
  const existing = await probe();
  if (existing !== null) {
    return existing;
  }
  const home = engineHome(engineId);
  applyNunchakuCompatibility(home);
  const backend = torchBackend(home);
  mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  const log = openSync(LOG_FILE, "w");
  serverProcess = spawn(
    pythonExecutable(home),
    launchArgs(backend, home),
    {
      cwd: home,
      env: launchEnv(backend, home),
      windowsHide: true,
      stdio: ["ignore", log, log],
    },
  );
  closeSync(log);
  serverProcess.on("error", (error) => {
    console.error(`ComfyUI 启动失败：${error.message}`);
    serverProcess = null;
  });
  serverProcess.on("exit", () => {
    serverProcess = null;
  });

  return await waitForServer({
    label: "ComfyUI",
    probe,
    timeoutMs: START_TIMEOUT_MS,
    intervalMs: 1000,
    cancelled: () => context?.cancelled || serverProcess === null,
    onCancel: stop,
    cancelMessage: "ComfyUI 启动已停止",
  });
}

export function stop() {
  loadedPresetId = null;
  if (serverProcess !== null) {
    killTree(serverProcess.pid);
    serverProcess = null;
  }
  // ComfyUI 可能由 ComfyCLI 或桌面版先启动；停止时也要回收占用端口的遗留进程。
  const owner = portOwnerPid(PORT, "main.py");
  if (owner !== null) {
    killTree(owner);
  }
}

export async function start() {
  await ensure();
}

// ComfyUI 实际可用的 LoRA 名称；服务未运行时返回 null，由本地目录清单兜底。
export async function availableLoras() {
  try {
    const response = await fetch(`${BASE}/object_info/LoraLoader`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json();
    const names = payload?.LoraLoader?.input?.required?.lora_name?.[0];
    if (!Array.isArray(names)) {
      return null;
    }
    return names.filter((name) => typeof name === "string" && name !== "");
  } catch {
    return null;
  }
}

let samplingCache = null;

function comboValues(info, input) {
  const value = info?.input?.required?.[input]?.[0] ?? info?.input?.optional?.[input]?.[0];
  return Array.isArray(value)
    ? value.filter((name) => typeof name === "string" && name !== "")
    : [];
}

async function objectInfo(nodeClass) {
  try {
    const response = await fetch(`${BASE}/object_info/${nodeClass}`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json();
    return payload?.[nodeClass] ?? null;
  } catch {
    return null;
  }
}

// ComfyUI 运行中时读取实际可用的采样器与调度器，停止时使用内置清单兜底。
export async function availableSampling() {
  if (samplingCache !== null && samplingCache.expires > Date.now()) {
    return samplingCache.value;
  }
  const fallback = {
    samplers: [...COMFYUI_SAMPLERS],
    schedulers: [...COMFYUI_SCHEDULERS],
  };
  const [ks, select, basic] = await Promise.all([
    objectInfo("KSampler"),
    objectInfo("KSamplerSelect"),
    objectInfo("BasicScheduler"),
  ]);
  const samplers = [...new Set([...comboValues(ks, "sampler_name"), ...comboValues(select, "sampler_name")])];
  const schedulers = [...new Set([...comboValues(ks, "scheduler"), ...comboValues(basic, "scheduler")])];
  const value = {
    samplers: samplers.length > 0 ? samplers : fallback.samplers,
    schedulers: schedulers.length > 0 ? schedulers : fallback.schedulers,
  };
  const live = ks !== null || select !== null || basic !== null;
  samplingCache = { value, expires: Date.now() + (live ? 30000 : 10000) };
  return value;
}

export async function load(preset = null, context = null) {
  context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "启动 ComfyUI" });
  await ensure(context);
  if (context?.cancelled) {
    throw new Error("作业已取消");
  }
  if (preset !== null) {
    if (loadedPresetId !== null && loadedPresetId !== preset.id) {
      await apiRequest("/free", { unload_models: true, free_memory: true }, 30000);
    }
    loadedPresetId = preset.id;
  }
  context?.progress?.({ stage: "ready", completed: 1, total: 1, detail: "装载完成" });
}

export async function unload() {
  loadedPresetId = null;
  if (!(await probe())) {
    return;
  }
  await apiRequest("/free", { unload_models: true, free_memory: true }, 30000);
}

export async function runtime() {
  const stats = await probe();
  return {
    running: stats !== null,
    presetId: loadedPresetId,
  };
}

// 已选条目的文件字段可能来自 LoRA 面板打开时的本地清单；
// ComfyUI 启动后实际名称可能带目录联接前缀，生成前再对齐一次。
async function resolveLoras(loras) {
  const names = await availableLoras();
  return resolveLoraFiles(loras, names);
}

export async function apiRequest(route, body, timeoutMs = 120000) {
  const response = await fetch(BASE + route, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  const payload = text === "" ? {} : JSON.parse(text);
  if (!response.ok) {
    const detail = payload.error ?? payload.message ?? `ComfyUI 返回 ${response.status}`;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return payload;
}

// 上传参考图，返回 ComfyUI 侧的图片名。
async function uploadImage(base64, filename) {
  const form = new FormData();
  form.append("image", new Blob([Buffer.from(base64, "base64")], { type: "image/png" }), filename);
  const response = await fetch(`${BASE}/upload/image`, { method: "POST", body: form });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`ComfyUI 接收图片失败：${text.slice(0, 200)}`);
  }
  const payload = JSON.parse(text);
  return { name: payload.name, subfolder: payload.subfolder ?? "" };
}

async function fetchImage(image) {
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder ?? "",
    type: image.type ?? "output",
  });
  const response = await fetch(`${BASE}/view?${query.toString()}`);
  if (!response.ok) {
    throw new Error(`ComfyUI 取图失败：${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

// 停止当前工作流：执行中的任务用 interrupt 打断，排队中的任务从队列移除。
async function cancelPrompt(promptId) {
  await Promise.allSettled([
    apiRequest("/interrupt", {}, 10000),
    apiRequest("/queue", { delete: [promptId] }, 10000),
  ]);
}

async function cleanupTransientPrompt(promptId, images, context) {
  if (context.transient !== true) {
    return;
  }
  cleanupComfyFiles(engineHome("comfyui"), images);
  await deleteComfyHistory(BASE, promptId);
}

function workflowProgressInfo(workflow) {
  const samplerNodes = new Set();
  const nodeTypes = new Map();
  for (const [nodeId, node] of Object.entries(workflow)) {
    const type = typeof node?.class_type === "string" ? node.class_type : "";
    nodeTypes.set(String(nodeId), type);
    if (/Sampler/i.test(type) && !/Select$/i.test(type)) {
      samplerNodes.add(String(nodeId));
    }
  }
  return { samplerNodes, nodeTypes };
}

// 提交工作流并等待完成，返回图片的 base64 列表。
async function runWorkflow(workflow, context, clientId) {
  if (context.cancelled) {
    throw new Error("作业已取消");
  }
  const submitted = await apiRequest("/prompt", { prompt: workflow, client_id: clientId });
  const promptId = submitted.prompt_id;
  context.external(promptId, () => cancelPrompt(promptId));
  const deadline = Date.now() + WORKFLOW_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    const history = await apiRequest(`/history/${promptId}`, undefined, 60000);
    const entry = history[promptId];
    if (entry !== undefined) {
      const status = entry.status ?? {};
      const failed = status.status_str === "error"
        || (status.completed === false && status.messages !== undefined);
      if (failed) {
        const failure = (status.messages ?? []).find((message) => message[0] === "execution_error");
        await cleanupTransientPrompt(promptId, outputImages(entry), context);
        throw new Error(failure?.[1]?.exception_message ?? "ComfyUI 工作流执行失败");
      }
      const images = outputImages(entry);
      if (images.length > 0) {
        try {
          return await Promise.all(images.map((image) => fetchImage(image)));
        } finally {
          await cleanupTransientPrompt(promptId, images, context);
        }
      }
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error("ComfyUI 工作流超时");
}

export async function generate(preset, options, context) {
  const config = preset.config;
  const references = options.references ?? [];
  const mask = typeof options.mask === "string" && options.mask !== "";
  const uploads = [];
  context.progress({ stage: "loading", completed: 0, total: 0, detail: "启动 ComfyUI" });
  context.external("startup", () => stop());
  await ensure(context);
  if (context.cancelled) {
    throw new Error("作业已取消");
  }
  const loras = await resolveLoras(options.loras ?? []);

  const fallback = config.checkpoint === undefined ? null : "checkpoint-text-to-image.json";
  const name = mask
    ? config.inpaint
    : references.length > 0
      ? config.referenceEdit ?? (config.checkpoint === undefined ? undefined : "checkpoint-image-to-image.json")
      : config.textToImage ?? fallback;
  if (name === undefined) {
    throw new Error(mask ? `${preset.label} 没有局部重绘工作流` : `${preset.label} 没有可用的 ComfyUI 工作流`);
  }
  const template = loadWorkflow(name);
  const values = {
    checkpoint: config.checkpoint,
    unet: config.unet,
    clip: config.clip,
    clip2: config.clip2,
    vae: config.vae,
    clipType: config.clipType,
    denoise: options.strength,
    prompt: options.prompt,
    negativePrompt: options.negativePrompt ?? "",
    cfgScale: options.cfgScale,
    seed: options.seed,
    steps: options.steps,
    width: options.width,
    height: options.height,
    batchSize: options.batchSize ?? 1,
    sampler: typeof options.sampler === "string" && options.sampler !== "" ? options.sampler : undefined,
    scheduler: typeof options.scheduler === "string" && options.scheduler !== "" ? options.scheduler : undefined,
    preview: options.preview === true,
    filenamePrefix: "igpu-draw/comfy",
    referenceImage: null,
    maskImage: null,
    loras,
    accelerator: typeof config.accelerator === "string" ? config.accelerator : "",
    acceleratorEngine: typeof config.acceleratorEngine === "string" ? config.acceleratorEngine : "",
    acceleratorModelType: typeof config.acceleratorModelType === "string" ? config.acceleratorModelType : "",
    acceleratorContext: config.acceleratorContext === true,
  };

  const clientId = randomUUID();
  let comfySocket = null;
  try {
    if (references.length > 0) {
      // 参考图要先传到 ComfyUI 的输入目录，工作流里的 LoadImage 才能取到。
      const uploaded = await uploadImage(references[0], `igpu-draw-reference-${randomUUID()}.png`);
      uploads.push(uploaded);
      values.referenceImage = uploaded.name;
    }
    if (mask) {
      const uploaded = await uploadImage(options.mask, `igpu-draw-mask-${randomUUID()}.png`);
      uploads.push(uploaded);
      values.maskImage = uploaded.name;
    }
    const workflow = buildWorkflow(template, values);
    context.progress({ stage: "loading", completed: 0, total: 0, detail: "装载模型与编码提示词" });
    comfySocket = await openComfySocket(clientId, context, {
      ...workflowProgressInfo(workflow),
      steps: options.steps,
      preview: options.preview === true,
    });
    const images = await runWorkflow(workflow, context, clientId);
    if (images.length === 0) {
      throw new Error("ComfyUI 没有返回图片");
    }
    loadedPresetId = preset.id;
    return { images };
  } finally {
    if (comfySocket !== null) {
      try {
        comfySocket.close();
      } catch {
      }
    }
    if (context.transient === true) {
      cleanupComfyFiles(
        engineHome("comfyui"),
        uploads.map((item) => ({ type: "input", subfolder: item.subfolder, filename: item.name })),
      );
    }
  }
}