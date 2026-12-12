// TheNoise：进程管理、HTTP 客户端与生成流程。
//
// TheNoise 以独立进程运行，启动时指定 dit、vae 与文本编码器，也可指定 LoRA 目录；
// 服务就绪后暴露作业接口、同步生成接口与 /lora。工作台走作业接口，
// 这样采样进度与取消都由后端驱动；文生图与图生图共用一套进程状态，
// 模型组合变化时重启进程。

import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { LORA_DIR, MODEL_DIR } from "../core/paths.mjs";
import { hardwareProfile } from "../core/hardware.mjs";
import { ENGINE_MANIFEST, engineHome, findEngine, requireEngine } from "../engines/registry.mjs";
import { killTree, portOwnerPid } from "../engines/processes.mjs";
import { sleep } from "../core/util.mjs";
import { waitForServer } from "../engines/readiness.mjs";

export const channel = "thenoise";
export const engineId = "thenoise";

const PORT = findEngine(engineId).port;
const BASE = `http://127.0.0.1:${PORT}`;
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const START_TIMEOUT_MS = 240000;
const POLL_INTERVAL_MS = 500;
const JOB_POLL_INTERVAL_MS = 250;

let serverProcess = null;
let loadedKey = null;
let loadedPresetId = null;

async function probe() {
  try {
    const response = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(800) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function cancelJobRequest(jobId) {
  const response = await fetch(`${BASE}/jobs/${jobId}/cancel`, {
    method: "POST",
    signal: AbortSignal.timeout(30000),
  });
  if (response.ok || response.status === 409) {
    return;
  }
  const text = (await response.text()).trim();
  throw new Error(text === "" ? `TheNoise 取消作业失败：${response.status}` : text.slice(0, 400));
}

async function call(route, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  const response = await fetch(BASE + route, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.startsWith("image/")) {
    if (!response.ok) {
      throw new Error(`TheNoise 返回 ${response.status}`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return { b64_json: bytes.toString("base64") };
  }
  const text = (await response.text()).trim();
  if (!response.ok) {
    throw new Error(text === "" ? `TheNoise 返回 ${response.status}` : text.slice(0, 400));
  }
  return text === "" ? {} : JSON.parse(text);
}


// 官方便携包在启动器里把厂商运行库加入 PATH；直接调用 python.exe 时要还原同样的路径。
// 安装清单记录 TheNoise 选择的是 CUDA 还是 ROCm；旧安装没有清单时按文件布局判断。
function installedTarget(directory) {
  try {
    const manifest = JSON.parse(readFileSync(path.join(directory, ENGINE_MANIFEST), "utf8"));
    if (manifest.target === "cuda") {
      return "cuda";
    }
    if (typeof manifest.target === "string" && /^gfx[0-9]{3}/i.test(manifest.target)) {
      return "rocm";
    }
  } catch {
    // 旧安装没有清单，继续按目录判断。
  }
  const sitePackages = path.join(directory, "Lib", "site-packages");
  if (existsSync(path.join(sitePackages, "_rocm_sdk_core"))) {
    return "rocm";
  }
  if (existsSync(path.join(sitePackages, "nvidia")) || existsSync(path.join(sitePackages, "torch", "lib", "torch_cuda.dll"))) {
    return "cuda";
  }
  const vendor = hardwareProfile().vendor;
  return vendor === "nvidia" ? "cuda" : vendor === "amd" ? "rocm" : "unknown";
}

function targetCompatible(target) {
  if (target === "unknown") {
    return true;
  }
  const vendor = hardwareProfile().vendor;
  if (vendor === "nvidia") {
    return target === "cuda";
  }
  if (vendor === "amd") {
    return target === "rocm";
  }
  return vendor === "unknown";
}

function nvidiaPaths(sitePackages) {
  const base = path.join(sitePackages, "nvidia");
  if (!existsSync(base)) {
    return [];
  }
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(base, entry.name, "bin"))
    .filter((entry) => existsSync(entry));
}

function launchEnvironment(directory) {
  const target = installedTarget(directory);
  const sitePackages = path.join(directory, "Lib", "site-packages");
  const entries = [
    path.join(sitePackages, "torch", "lib"),
    sitePackages,
    directory,
  ];
  if (target === "rocm") {
    entries.push(
      path.join(sitePackages, "_rocm_sdk_core", "bin"),
      path.join(sitePackages, "_rocm_sdk_core", "lib"),
      path.join(sitePackages, "_rocm_sdk_core", "lib", "llvm", "lib"),
      path.join(sitePackages, "_rocm_sdk_libraries", "bin"),
    );
  } else if (target === "cuda") {
    entries.push(...nvidiaPaths(sitePackages));
  }
  const env = {
    ...process.env,
    PATH: [...entries, process.env.PATH ?? ""].join(path.delimiter),
    TRITON_DEFAULT_FP_FUSION: "1",
  };
  if (target === "rocm") {
    env.TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL = "1";
    env.MIOPEN_FIND_MODE = "FAST";
  }
  return env;
}

export function accelerationProfile() {
  const target = installedTarget(engineHome(engineId));
  return {
    backend: target,
    compatible: targetCompatible(target),
    backendLabel: target === "cuda" ? "NVIDIA CUDA" : target === "rocm" ? "AMD ROCm" : "未检测",
  };
}

export function runtimeCompatible() {
  return targetCompatible(installedTarget(engineHome(engineId)));
}

export async function start(preset) {
  if (preset === null || preset.channel !== channel) {
    throw new Error("当前模型不走 TheNoise 通道，换一个模型再启动");
  }
  await load(preset);
}

export async function stop() {
  loadedPresetId = null;
  if (serverProcess !== null) {
    serverProcess.kill();
    serverProcess = null;
  }
  loadedKey = null;
  const owner = portOwnerPid(PORT, "thenoise");
  if (owner !== null) {
    killTree(owner);
  }
}

export async function load(preset, context = null, report = true) {
  requireEngine(engineId);
  const spec = preset.config;
  const key = `${spec.dit}|${spec.vae}|${spec.textEncoder}|${spec.ditLow ?? ""}|${spec.audioVae ?? ""}|${spec.spatialUpscaler ?? ""}|${spec.textProjection ?? ""}`;
  if (report) {
    context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "准备 TheNoise 运行时" });
  }
  if (loadedKey === key) {
    if (await probe() !== null) {
      loadedPresetId = preset.id;
      if (report) {
        context?.progress?.({ stage: "ready", completed: 1, total: 1, detail: "已装载" });
      }
      return;
    }
    loadedKey = null;
  }

  stop();
  if (report) {
    context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "启动 TheNoise 进程" });
  }
  const directory = engineHome(engineId);
  if (!targetCompatible(installedTarget(directory))) {
    throw new Error("TheNoise 安装包与当前显卡不匹配，请在引擎面板重新安装对应版本");
  }
  const args = [
    "-s",
    "-m",
    "thenoise",
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    String(PORT),
    "--dit",
    path.join(MODEL_DIR, spec.dit),
    "--vae",
    path.join(MODEL_DIR, spec.vae),
    "--text-encoder",
    path.join(MODEL_DIR, spec.textEncoder),
    "--lora-dir",
    LORA_DIR,
    "--device",
    "cuda",
  ];
  for (const [flag, value] of [
    ["--dit-low", spec.ditLow],
    ["--audio-vae", spec.audioVae],
    ["--spatial-upscaler", spec.spatialUpscaler],
    ["--text-projection", spec.textProjection],
  ]) {
    if (typeof value === "string" && value !== "") {
      args.push(flag, path.join(MODEL_DIR, value));
    }
  }
  serverProcess = spawn(
    path.join(directory, "python.exe"),
    args,
    { cwd: directory, env: launchEnvironment(directory), windowsHide: true, stdio: "ignore" },
  );
  serverProcess.on("error", (error) => {
    console.error(`TheNoise 启动失败：${error.message}`);
    serverProcess = null;
    loadedKey = null;
  });
  serverProcess.on("exit", () => {
    serverProcess = null;
    loadedKey = null;
  });

  await waitForServer({
    label: "TheNoise",
    probe,
    timeoutMs: START_TIMEOUT_MS,
    intervalMs: POLL_INTERVAL_MS,
    cancelled: () => context?.cancelled || serverProcess === null,
    onCancel: stop,
    cancelMessage: "TheNoise 启动已停止",
    timeoutMessage: "TheNoise 在规定时间内没有就绪，首次启动需要编译内核，耗时较长",
  });
  loadedKey = key;
  loadedPresetId = preset.id;
  if (report) {
    context?.progress?.({ stage: "ready", completed: 1, total: 1, detail: "装载完成" });
  }
}

export async function runtime() {
  const health = await probe();
  return {
    running: health !== null,
    presetId: loadedPresetId,
    models: health?.models ?? null,
  };
}

function named(value) {
  if (typeof value !== "string" || value === "" || value === "default") {
    return undefined;
  }
  return value;
}

export async function generate(preset, options, context) {
  context.progress({ stage: "loading", completed: 0, total: options.steps, detail: "启动 TheNoise" });
  context.external("startup", () => stop());
  await load(preset, context, false);
  if (context.cancelled) {
    throw new Error("作业已取消");
  }

  const body = {
    prompt: options.prompt,
    negative_prompt: options.negativePrompt ?? "",
    width: options.width,
    height: options.height,
    steps: options.steps,
    guidance_scale: options.cfgScale,
    seed: options.seed,
  };
  if (named(options.sampler) !== undefined) {
    body.sampler = options.sampler;
  }
  if (typeof preset.config.refMethod === "string" && preset.config.refMethod !== "") {
    body.ref_method = preset.config.refMethod;
  }
  if (preset.config.kvCache === true) {
    body.kv_cache = true;
  }
  if (typeof preset.config.attention === "string" && preset.config.attention !== "") {
    body.attention = preset.config.attention;
  }
  if (options.loras !== undefined && options.loras.length > 0) {
    body.lora_specs = options.loras.map((item) =>
      item.weight === 1 ? item.id : `${item.id}:${item.weight}`,
    );
  }

  context.progress({ stage: "sampling", completed: 0, total: options.steps, detail: "等待采样" });
  const references = options.references ?? [];
  const route = references.length > 0 ? "/jobs/edit" : "/jobs/text2image";
  const submitted = await call(route, references.length > 0 ? { ...body, image: references } : body);
  const jobId = submitted.id;
  if (typeof jobId !== "string" || jobId === "") {
    throw new Error("TheNoise 没有返回作业标识");
  }
  context.external(jobId, () => cancelJobRequest(jobId));

  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  while (true) {
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    if (Date.now() > deadline) {
      throw new Error("TheNoise 生成超时");
    }
    const state = await call(`/jobs/${jobId}`, undefined, 30000);
    const progress = state.progress ?? {};
    context.progress({
      stage: progress.stage ?? state.status ?? "sampling",
      completed: Number(progress.step ?? 0),
      total: Number(progress.of ?? options.steps),
      detail: "",
    });
    if (state.status === "completed") {
      break;
    }
    if (state.status === "failed") {
      throw new Error(state.error ?? "TheNoise 生成失败");
    }
    if (state.status === "canceled" || state.status === "cancelled") {
      throw new Error("作业已取消");
    }
    await sleep(JOB_POLL_INTERVAL_MS);
  }

  const payload = await call(`/jobs/${jobId}/content`, undefined, 60000);
  if (typeof payload.b64_json !== "string") {
    throw new Error("TheNoise 没有返回图片");
  }
  return { images: [payload.b64_json] };
}