// stable-diffusion.cpp：进程管理、HTTP 客户端与生成流程。
//
// 服务端提供作业式接口 /sdcpp/v1：提交作业、轮询进度、取回图片、取消作业。
// 采样器与调度器清单从 A1111 兼容接口读取。

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { currentDirectoryRevision, LORA_DIRS, MODEL_DIR, MODEL_DIRS } from "../core/paths.mjs";
import { formatDataUrl } from "../core/media.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { splitLoraId } from "../loras/paths.mjs";
import { engineHome, findEngine, requireEngine } from "../engines/registry.mjs";
import { executableName } from "../engines/platform.mjs";
import { killTree, portOwnerPid } from "../engines/processes.mjs";
import { waitForServer } from "../engines/readiness.mjs";
import { sleep } from "../core/util.mjs";

export const channel = "sd-cpp";
export const engineId = "sd-cpp";

const PORT = findEngine(engineId).port;
const BASE = `http://127.0.0.1:${PORT}`;
const EXECUTABLE = executableName("sd-server");
const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const START_TIMEOUT_MS = 30000;
const POLL_INTERVAL_MS = 800;
// 显式配置的 LoRA 目录若位于其他模型根下，也要把父目录交给 sd-server 扫描。
function sdModelDirs() {
  const directories = [...MODEL_DIRS];
  for (const loraDir of LORA_DIRS) {
    const parent = path.dirname(loraDir);
    const name = path.basename(loraDir).toLowerCase();
    if ((name === "loras" || name === "lora") && !directories.includes(parent)) {
      directories.push(parent);
    }
  }
  return directories;
}

let serverProcess = null;
let starting = null;
let loadedPresetId = null;
let startedRevision = -1;

async function probe() {
  try {
    const response = await fetch(`${BASE}/sdcpp/v1/models/status`, {
      signal: AbortSignal.timeout(800),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function request(route, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  const response = await fetch(BASE + route, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  const payload = text === "" ? {} : JSON.parse(text);
  if (!response.ok) {
    const message = payload.error ?? payload.detail ?? payload.message ?? `stable-diffusion.cpp 返回 ${response.status}`;
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
}

export function paths() {
  const directory = engineHome(engineId);
  return {
    executable: path.join(directory, EXECUTABLE),
    directory,
    modelDir: MODEL_DIR,
    port: PORT,
  };
}

export function ensure() {
  if (starting === null) {
    starting = startAndWait().finally(() => {
      starting = null;
    });
  }
  return starting;
}

async function startAndWait() {
  const directory = requireEngine(engineId);
  if (await probe()) {
    if (startedRevision !== -1 && startedRevision !== currentDirectoryRevision()) {
      stop();
    } else {
      return PORT;
    }
  }
  if (serverProcess === null) {
    startServer(directory);
  }
  await waitForServer({
    label: "sd-server",
    probe,
    timeoutMs: START_TIMEOUT_MS,
    intervalMs: 500,
  });
  return PORT;
}

function startServer(directory) {
  const config = runtimeSettings().sdCpp;
  const args = [
    "--listen-port",
    String(PORT),
    "--log-level",
    "warn",
    "--auto-fit",
    "on",
    "--max-vram",
    config.maxVram,
    "--flash-attn",
    "auto",
  ];
  for (const modelDirectory of sdModelDirs()) {
    args.push("--model-dir", modelDirectory);
  }
  if (config.cacheMode !== "") {
    args.push("--cache-mode", config.cacheMode);
  }
  startedRevision = currentDirectoryRevision();
  serverProcess = spawn(path.join(directory, EXECUTABLE), args, {
    cwd: directory,
    windowsHide: true,
    stdio: "ignore",
  });
  serverProcess.on("error", (error) => {
    console.error(`sd-server 启动失败：${error.message}`);
    serverProcess = null;
  });
  serverProcess.on("exit", () => {
    serverProcess = null;
  });
}

// 停止 sd-server：结束自己启动的进程，并回收占用端口的遗留进程。
export function stop() {
  loadedPresetId = null;
  startedRevision = -1;
  if (serverProcess !== null) {
    serverProcess.kill();
    serverProcess = null;
  }
  const owner = portOwnerPid(PORT, "sd-server");
  if (owner !== null) {
    killTree(owner);
  }
}

async function status() {
  if (!(await probe())) {
    return { state: "stopped", models: {}, recipe: null };
  }
  return await request("/sdcpp/v1/models/status", undefined, 20000);
}

function namesOf(payload) {
  if (!Array.isArray(payload)) {
    return [];
  }
  return payload
    .map((item) => (typeof item === "string" ? item : item.name))
    .filter((name) => typeof name === "string" && name !== "");
}

export async function summary() {
  const state = await status();
  if (state.state !== "ready") {
    return { ...state, presetId: null, samplers: [], schedulers: [] };
  }
  const [samplers, schedulers] = await Promise.all([
    request("/sdapi/v1/samplers", undefined, 20000),
    request("/sdapi/v1/schedulers", undefined, 20000),
  ]);
  return { ...state, presetId: loadedPresetId, samplers: namesOf(samplers), schedulers: namesOf(schedulers) };
}

// stable-diffusion.cpp 用 FNV-1a 的十六进制值标识第一个之外的模型根。
// LoRA 清单来自这些根，额外目录需要先换算成服务端返回的带前缀路径。
function rootHash(directory) {
  const key = realpathSync.native(directory).replace(/\\/g, "/");
  const normalized = process.platform === "win32" ? key.toLowerCase() : key;
  let hash = 14695981039346656037n;
  for (const byte of Buffer.from(normalized, "utf8")) {
    hash ^= BigInt(byte);
    hash = (hash * 1099511628211n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

async function resolveLoraPaths(loras) {
  if (loras.length === 0) {
    return [];
  }
  if (LORA_DIRS.length <= 1) {
    return loras.map((item) => ({ path: item.id, multiplier: item.weight }));
  }
  const catalog = await request("/sdapi/v1/loras", undefined, 20000);
  const paths = (Array.isArray(catalog) ? catalog : [])
    .map((item) => item.path)
    .filter((item) => typeof item === "string" && item !== "");
  return loras.map((item) => {
    const { index, relative } = splitLoraId(item.id);
    const expected = index === 0
      ? relative
      : `@${rootHash(LORA_DIRS[index])}/${relative}`;
    const exact = paths.find((candidate) => candidate === expected);
    const fallback = index === 0
      ? undefined
      : paths.find((candidate) => candidate.endsWith(`/${relative}`));
    if (exact === undefined && fallback === undefined) {
      throw new Error(`stable-diffusion.cpp 没有列出 LoRA：${relative}`);
    }
    return { path: exact ?? fallback, multiplier: item.weight };
  });
}

async function resolveModelIds(models) {
  if (MODEL_DIRS.length <= 1) {
    return models;
  }
  const catalog = await request("/sdcpp/v1/model-files", undefined, 20000);
  const files = Array.isArray(catalog.files) ? catalog.files : [];
  const resolved = {};
  for (const [slot, relative] of Object.entries(models)) {
    const file = files.find((item) => item.relative_path === relative || item.id === relative);
    resolved[slot] = file?.id ?? relative;
  }
  return resolved;
}

export async function load(preset, context = null, report = true) {
  if (report) {
    context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "启动 stable-diffusion.cpp" });
  }
  await ensure();
  if (context?.cancelled) {
    throw new Error("作业已取消");
  }
  const state = await status();
  const models = preset.config.models;
  if (models === undefined) {
    throw new Error(`${preset.label} 没有 stable-diffusion.cpp 的权重配置`);
  }
  const selection = await resolveModelIds(models);
  const loaded = state.state === "ready"
    && state.recipe === preset.recipe
    && Object.entries(selection).every(([slot, file]) => state.models?.[slot] === file);
  if (!loaded) {
    if (report) {
      context?.progress?.({ stage: "loading", completed: 0, total: 1, detail: "装载权重" });
    }
    await request("/sdcpp/v1/models/load", { recipe: preset.recipe, models: selection }, 300000);
  }
  loadedPresetId = preset.id;
  if (report) {
    context?.progress?.({ stage: "ready", completed: 1, total: 1, detail: "装载完成" });
  }
}

export async function unload() {
  loadedPresetId = null;
  if (!(await probe())) {
    return;
  }
  await request("/sdcpp/v1/models/unload", {}, 60000);
}

export async function runtime() {
  const state = await status();
  return {
    running: state.state === "ready",
    recipe: state.recipe ?? null,
    models: state.models ?? {},
    presetId: loadedPresetId,
  };
}

export async function start() {
  await ensure();
}

// 采样器与调度器留空时由后端自行决定。
function named(value) {
  if (typeof value !== "string" || value === "" || value === "default") {
    return undefined;
  }
  return value;
}

function pngDataUrl(base64) {
  return formatDataUrl("image/png", base64);
}

// stable-diffusion.cpp 的参考图：单张走 init_image，多张走原生 ref_images。
function referenceLayout(preset, options) {
  const references = options.references ?? [];
  const layout = { initImage: null, refImages: [], maskImage: null };
  if (references.length === 0) {
    return layout;
  }
  if (typeof options.mask === "string" && options.mask !== "") {
    layout.initImage = pngDataUrl(references[0]);
    layout.maskImage = pngDataUrl(options.mask);
    return layout;
  }
  if (references.length === 1 || preset.config.nativeReferences !== true) {
    layout.initImage = pngDataUrl(references[0]);
    return layout;
  }
  layout.refImages = references.map(pngDataUrl);
  return layout;
}

async function buildBody(preset, options) {
  const layout = referenceLayout(preset, options);
  const loras = await resolveLoraPaths(options.loras ?? []);
  return {
    prompt: options.prompt,
    negative_prompt: options.negativePrompt ?? "",
    width: options.width,
    height: options.height,
    seed: options.seed,
    batch_count: options.batchSize ?? 1,
    strength: options.strength,
    sample_params: {
      sample_steps: options.steps,
      sample_method: named(options.sampler),
      scheduler: named(options.scheduler),
      guidance: { txt_cfg: options.cfgScale },
    },
    lora: loras,
    output_format: "png",
    output_compression: 100,
    cache_mode: "easycache",
    preview: options.preview === true ? "vae" : "none",
    preview_interval: 1,
    auto_resize_ref_image: true,
    increase_ref_index: false,
    init_image: layout.initImage,
    ref_images: layout.refImages,
    mask_image: layout.maskImage,
  };
}

async function submitImage(body) {
  const payload = await request("/sdcpp/v1/img_gen", body);
  const id = payload.id ?? payload.job_id ?? payload.jobId;
  if (typeof id !== "string" || id === "") {
    throw new Error("stable-diffusion.cpp 没有返回作业标识");
  }
  return id;
}

export async function generate(preset, options, context) {
  context.progress({ stage: "loading", completed: 0, total: 0, detail: "装载权重" });
  context.external("startup", () => stop());
  await load(preset, context, false);
  if (context.cancelled) {
    throw new Error("作业已取消");
  }

  context.progress({ stage: "preparing", completed: 0, total: 0, detail: "提交生成任务" });
  const jobId = await submitImage(await buildBody(preset, options));
  context.external(jobId, () => request(`/sdcpp/v1/jobs/${jobId}/cancel`, {}, 30000));

  while (true) {
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    const state = await request(`/sdcpp/v1/jobs/${jobId}`, undefined, 30000);
    const progress = state.progress ?? {};
    const stage = typeof progress.stage === "string" && progress.stage !== ""
      ? progress.stage
      : state.status === "queued"
        ? "queued"
        : state.status === "running"
          ? "sampling"
          : state.status === "completed"
            ? "saving"
            : "preparing";
    const completed = Number(progress.completed ?? progress.step ?? 0);
    const total = Number(progress.total ?? progress.of ?? options.steps);
    context.progress({
      stage,
      completed: stage === "sampling" ? completed : 0,
      total: stage === "sampling" ? (Number.isFinite(total) && total > 0 ? total : options.steps) : 0,
      detail: typeof progress.detail === "string" ? progress.detail : stage === "sampling" ? "采样中" : "",
    });
    if (typeof state.preview?.b64_json === "string") {
      context.preview(state.preview.b64_json, "image/png");
    }
    if (state.status === "completed") {
      const images = (state.result?.images ?? [])
        .map((item) => item.b64_json)
        .filter((item) => typeof item === "string");
      if (images.length === 0) {
        throw new Error("stable-diffusion.cpp 没有返回图片");
      }
      return { images };
    }
    if (state.status === "failed") {
      throw new Error(state.error ?? "stable-diffusion.cpp 生成失败");
    }
    if (state.status === "cancelled") {
      throw new Error("作业已取消");
    }
    await sleep(POLL_INTERVAL_MS);
  }
}