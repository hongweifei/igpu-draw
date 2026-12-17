// VigenFlow：进程管理、HTTP 客户端、权重布局与生成流程。
//
// Windows 服务端由 start_windows.bat 拉起，Linux 直接运行 server_running/vgf-serve。
// 停止时必须连同整棵进程树一起结束，否则 worker 会成为孤儿继续占用端口与 NPU 内存。
// 服务端把每个模型的权重解析为「权重根 + 权重目录名」，权重根跟着程序包位置走。

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { engineHome, engineWeights, findEngine, requireEngine } from "../engines/registry.mjs";
import { IS_WINDOWS } from "../core/platform.mjs";
import { killTree, portOwnerPid, waitPortReleased } from "../engines/processes.mjs";
import { waitForServer } from "../engines/readiness.mjs";
import { consumeImageResponse } from "./vigenflow-stream.mjs";

export const channel = "npu";
export const engineId = "vigenflow";

const engine = findEngine(engineId);
const PORT = engine.port;
const BASE = `http://127.0.0.1:${PORT}`;
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const START_TIMEOUT_MS = 300000;
const POLL_INTERVAL_MS = 800;
const PORT_RELEASE_TIMEOUT_MS = 15000;

// 服务端的模型标识到权重目录名的对应关系，取自发行包里的 prepare/prepare_models.jsonc。
const WEIGHTS_DIRECTORIES = {
  "flux2-klein-4B": "flux2_klein_4B",
  "flux2-klein-4B-edit": "flux2_klein_4B",
  "flux1-schnell": "flux1_schnell",
  "z-image-turbo": "z_image_turbo",
  "krea2-turbo": "krea2_turbo",
  "qwen-image-2.1-turbo": "qwen_image_2_1_turbo",
  "qwen-image-2.1-turbo-edit": "qwen_image_2_1_turbo",
  "flux3-image-klein": "flux3_image_klein",
  "flux3-image-klein-edit": "flux3_image_klein",
  "moss-image-sft": "moss_image_sft",
  "seedvr2-3B": "seedvr2",
  "ltx-video-2B": "ltx_video_2B",
};

let serverProcess = null;
let activeModel = null;
let loadedPresetId = null;
const modelCapabilities = new Map();

// 模型对应的权重目录名。
export function weightsDirectory(model) {
  const directory = WEIGHTS_DIRECTORIES[model];
  if (directory === undefined) {
    throw new Error(`VigenFlow 模型 ${model} 没有对应的权重目录`);
  }
  return directory;
}

// 权重根目录：跟着程序包位置走，服务端与 iGPU Draw 必须指向同一个目录。
export function weightsRoot() {
  return engineWeights(engine);
}

// 某个模型的权重是否已经准备完成。
export function weightsReady(model) {
  try {
    const root = weightsRoot();
    return root !== null && existsSync(path.join(root, weightsDirectory(model), "prepare_manifest.json"));
  } catch {
    return false;
  }
}

// 某个模型的权重目录绝对路径。
function modelWeightsPath(model) {
  const root = weightsRoot();
  if (root === null) {
    throw new Error("VigenFlow 没有找到权重根目录，先安装 VigenFlow 程序包");
  }
  return path.join(root, weightsDirectory(model));
}

async function probe() {
  try {
    const response = await fetch(`${BASE}/v1/models`, { signal: AbortSignal.timeout(1500) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function responseError(response) {
  const text = await response.text();
  let payload = {};
  try {
    payload = text === "" ? {} : JSON.parse(text);
  } catch {
    payload = { error: text };
  }
  const message = payload.error ?? payload.detail ?? payload.message ?? `VigenFlow 返回 ${response.status}`;
  throw new Error(typeof message === "string" ? message : JSON.stringify(message));
}

async function request(route, body, timeoutMs = REQUEST_TIMEOUT_MS, signal = null, onPreview = null) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (onPreview !== null) {
    headers.Accept = "text/event-stream";
  }
  const response = await fetch(BASE + route, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal === null ? timeout : AbortSignal.any([timeout, signal]),
  });
  if (!response.ok) {
    return responseError(response);
  }
  if (onPreview !== null) {
    return consumeImageResponse(response, onPreview);
  }
  const text = await response.text();
  return text === "" ? {} : JSON.parse(text);
}

function formValue(value) {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (value !== null && typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value);
}

// 编辑接口用 multipart 传递参考图，每张图一个 image 字段。
async function edit(route, fields, images, timeoutMs = REQUEST_TIMEOUT_MS, signal = null, onPreview = null) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, formValue(value));
  }
  for (const [index, image] of images.entries()) {
    form.append("image", new Blob([image], { type: "image/png" }), `reference-${index}.png`);
  }
  const response = await fetch(BASE + route, {
    method: "POST",
    headers: { Accept: onPreview === null ? "application/json" : "text/event-stream" },
    body: form,
    signal: signal === null ? AbortSignal.timeout(timeoutMs) : AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
  });
  if (!response.ok) {
    return responseError(response);
  }
  if (onPreview !== null) {
    return consumeImageResponse(response, onPreview);
  }
  const text = await response.text();
  return text === "" ? {} : JSON.parse(text);
}

// 服务端公布的模型能力：可用尺寸、步数、参考图上限与 LoRA 清单。
export async function models() {
  const payload = await probe();
  if (payload === null) {
    return null;
  }
  const result = {};
  modelCapabilities.clear();
  for (const item of payload.data ?? []) {
    const capabilities = {
      supportsPreview: item.supports_preview === true,
      supportsCancel: item.supports_cancel === true,
      keepDenoising: typeof item.keep_denoising === "boolean" ? item.keep_denoising : null,
    };
    modelCapabilities.set(item.id, capabilities);
    result[item.id] = {
      id: item.id,
      ...capabilities,
      steps: item.supported_steps ?? [],
      defaultSteps: item.default_steps ?? null,
      sizes: item.supported_sizes ?? [],
      sizeLimits: item.size_limits ?? null,
      referenceLimit: item.reference_limit ?? 0,
      referenceTokenLimit: item.reference_token_limit ?? 0,
      nativeReferences: item.native_references === true,
      editsImage: item.edits_image === true,
      upscales: item.upscales === true,
      promptRequired: item.prompt_required !== false,
      video: item.video === true,
      loras: (item.loras ?? []).map((lora) => ({
        id: lora.name,
        label: lora.name,
        file: lora.file ?? "",
        weight: lora.scale ?? 1,
        trigger: lora.trigger ?? "",
        license: lora.license ?? "",
        status: lora.status ?? "unknown",
        enabled: lora.enabled === true,
        steps: lora.steps ?? null,
      })),
    };
  }
  return result;
}

async function capabilitiesFor(model) {
  if (!modelCapabilities.has(model)) {
    await models();
  }
  return modelCapabilities.get(model) ?? null;
}

// 服务端启动命令：Windows 走官方批处理，Linux 直接运行包内 ELF 服务端。
// 两者接受同一组参数（--model/-p/--weights-path）。
function launchCommand(directory, model, port, weights) {
  const args = ["--model", model, "--port", String(port), "--weights-path", weights];
  return IS_WINDOWS
    ? { command: "cmd.exe", args: ["/c", "start_windows.bat", ...args] }
    : { command: path.join(directory, "server_running", "vgf-serve"), args };
}

export function stop() {
  if (serverProcess !== null) {
    killTree(serverProcess.pid);
    serverProcess = null;
  }
  activeModel = null;
  loadedPresetId = null;
  modelCapabilities.clear();
  const owner = portOwnerPid(PORT, "vgf-serve");
  if (owner !== null) {
    killTree(owner);
  }
}

export async function start(preset) {
  if (preset === null || preset.channel !== channel) {
    throw new Error("当前模型不走 VigenFlow 通道，换一个模型再启动");
  }
  await ensure(preset.config.model);
}

export async function load(preset, context = null) {
  context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "启动 VigenFlow" });
  await ensure(preset.config.model, context);
  loadedPresetId = preset.id;
  context?.progress?.({ stage: "ready", completed: 1, total: 1, detail: "装载完成" });
}

export async function ensure(model, context = null) {
  requireEngine(engineId);
  if (activeModel === model) {
    if (await probe() !== null) {
      return;
    }
    activeModel = null;
  }
  stop();
  if (!(await waitPortReleased(PORT, PORT_RELEASE_TIMEOUT_MS))) {
    throw new Error(`VigenFlow 端口 ${PORT} 仍被其他进程占用，无法启动`);
  }
  const weights = modelWeightsPath(model);
  if (!existsSync(weights)) {
    throw new Error(`VigenFlow 权重未就绪：缺少 ${weightsDirectory(model)}，在引擎面板里准备权重`);
  }

  const directory = engineHome(engineId);
  const { command, args } = launchCommand(directory, model, PORT, weights);
  serverProcess = spawn(
    command,
    args,
    { cwd: directory, windowsHide: true, stdio: "ignore" },
  );
  serverProcess.on("error", (error) => {
    console.error(`VigenFlow 启动失败：${error.message}`);
    serverProcess = null;
    activeModel = null;
  });
  serverProcess.on("exit", () => {
    serverProcess = null;
    activeModel = null;
  });

  await waitForServer({
    label: "VigenFlow",
    probe,
    timeoutMs: START_TIMEOUT_MS,
    intervalMs: POLL_INTERVAL_MS,
    cancelled: () => context?.cancelled === true,
    onCancel: stop,
    cancelMessage: "作业已取消",
  });
  activeModel = model;
}

export async function runtime() {
  const health = await probe();
  return {
    running: health !== null,
    presetId: loadedPresetId,
    model: activeModel,
  };
}

export async function generate(preset, options, context) {
  const config = preset.config;
  const references = options.references ?? [];
  if (preset.upscale === true && references.length !== 1) {
    throw new Error(`${preset.label} 需要且只接收一张图片`);
  }
  const model = references.length > 0 ? config.editModel : config.model;
  if (model === undefined) {
    throw new Error(`${preset.label} 没有配套的 VigenFlow 编辑模型`);
  }
  const promptRequired = preset.promptRequired !== false;

  context.progress({ stage: "loading", completed: 0, total: 0, detail: "启动 VigenFlow" });
  const controller = new AbortController();
  let cancelSupported = false;
  // 支持取消接口的服务端可以在保留权重的情况下停止当前图片；旧版本直接结束进程。
  context.external("vigenflow", () => {
    if (cancelSupported) {
      void request("/v1/cancel", {}, 5000)
        .catch(() => stop())
        .finally(() => controller.abort());
      return;
    }
    controller.abort();
    stop();
  });
  let capabilities = null;
  try {
    await ensure(model, context);
    loadedPresetId = preset.id;
  } catch (error) {
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    throw error;
  }
  if (context.cancelled) {
    throw new Error("作业已取消");
  }
  capabilities = await capabilitiesFor(model);
  cancelSupported = capabilities?.supportsCancel === true;

  const { hasMissingDefaultLoras } = await import("./vigenflow-loras.mjs");
  const defaultLorasMissing = preset.upscale !== true
    && (options.loras === undefined || options.loras.length === 0)
    && await hasMissingDefaultLoras(model);
  if (defaultLorasMissing) {
    // 基础模型没有 LoRA 加速时，四步采样只能得到模糊轮廓；至少保留八步。
    options.steps = Math.max(Number(options.steps) || 1, 8);
  }

  const body = {
    model,
    n: options.batchSize ?? 1,
    size: `${options.width}x${options.height}`,
    seed: options.seed,
    // keep_denoising 是布尔开关：保持去噪权重常驻，后续生成不必重新装载。
    // 它与重绘强度无关，重绘强度由 VigenFlow 自身的采样过程决定。
  };
  if (capabilities?.keepDenoising !== false) {
    body.keep_denoising = true;
  }
  const streamPreview = options.preview === true && capabilities?.supportsPreview === true;
  if (streamPreview) {
    body.stream = true;
    body.preview = { interval: 1, size: 512 };
  }
  if (promptRequired) {
    body.prompt = options.prompt;
    body.negative_prompt = options.negativePrompt ?? "";
    if (options.steps !== undefined) {
      body.steps = options.steps;
    }
  }
  if (preset.upscale !== true) {
    if (options.loras !== undefined && options.loras.length > 0) {
      body.loras = options.loras.map((item) => item.id);
    } else if (defaultLorasMissing) {
      // 默认 LoRA 没有落盘时，VigenFlow 会尝试自行下载；下载器在部分网络环境中
      // 无法完成，生成会直接失败。此时显式关闭默认 LoRA，用基础模型出图。
      body.loras = ["none"];
    }
  }

  const detail = defaultLorasMissing ? "默认 LoRA 未下载，使用无 LoRA 模式" : preset.upscale === true ? "等待放大" : "等待采样";
  let samplingStarted = !streamPreview;
  context.progress(streamPreview
    ? {
      stage: "preparing",
      completed: 0,
      total: 0,
      detail: defaultLorasMissing ? detail : "等待首帧采样",
    }
    : {
      stage: "sampling",
      completed: 0,
      total: options.steps,
      detail,
    });
  const onPreview = streamPreview
    ? (image, mime, frame) => {
      if (!samplingStarted) {
        samplingStarted = true;
        context.progress({ stage: "sampling", completed: 0, total: options.steps, detail: "采样中" });
      }
      context.preview(image, mime);
      const step = Number(frame.step);
      const steps = Number(frame.steps);
      if (Number.isFinite(step) && Number.isFinite(steps) && steps > 0) {
        context.progress({
          stage: "sampling",
          completed: Math.min(Math.max(step, 0), steps),
          total: steps,
          detail: `采样 ${step}/${steps}`,
        });
      }
    }
    : null;
  let payload;
  try {
    if (references.length > 0) {
      const images = references.map((reference) => Buffer.from(reference, "base64"));
      payload = await edit("/v1/images/edits", body, images, REQUEST_TIMEOUT_MS, controller.signal, onPreview);
    } else {
      payload = await request("/v1/images/generations", body, REQUEST_TIMEOUT_MS, controller.signal, onPreview);
    }
  } catch (error) {
    if (context.cancelled || error.name === "AbortError") {
      throw new Error("作业已取消");
    }
    throw error;
  }
  const images = (payload.data ?? []).map((item) => item.b64_json).filter(Boolean);
  if (images.length === 0) {
    throw new Error("VigenFlow 没有返回图片");
  }
  return { images };
}