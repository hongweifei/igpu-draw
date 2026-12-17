// OpenVINO GenAI：Intel GPU / NPU 原生推理通道。
//
// OpenVINO GenAI 接收 OpenVINO IR 模型目录，而不是 safetensors 文件。
// Python worker 负责装载与生成，Node 侧负责进程生命周期、取消、进度和作业交接。
// 停止作业时直接结束 worker，确保采样线程立即释放 GPU/NPU 资源。

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import { currentDirectoryRevision, ROOT, TMP_DIR } from "../core/paths.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { engineHome, findEngine, requireEngine } from "../engines/registry.mjs";
import { venvLayout } from "../engines/platform.mjs";
import { killTree, portOwnerPid } from "../engines/processes.mjs";
import { waitForServer } from "../engines/readiness.mjs";
import { openvinoModelPath, openvinoModelRoot } from "../models/openvino/paths.mjs";

export const channel = "openvino";
export const engineId = "openvino";

const engine = findEngine(engineId);
const PORT = engine.port;
const BASE = `http://127.0.0.1:${PORT}`;
const WORKER = path.join(ROOT, "server", "backends", "openvino_worker.py");
const LOG_FILE = path.join(TMP_DIR, "openvino.log");
const REQUEST_TIMEOUT_MS = 30 * 60 * 1000;
const START_TIMEOUT_MS = 180000;

function device() {
  return runtimeSettings().openvino.device;
}

let serverProcess = null;
let loadedPresetId = null;
let startedRevision = -1;
let activeContext = null;
let stdoutBuffer = "";
let stderrLog = null;

function pythonExecutable() {
  const layout = venvLayout(engineHome(engineId));
  return existsSync(layout.python) ? layout.python : path.join(engineHome(engineId), engine.marker);
}

async function probe() {
  try {
    const response = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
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
  let payload = {};
  if (text !== "") {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text.slice(0, 500) };
    }
  }
  if (!response.ok) {
    throw new Error(payload.error ?? `OpenVINO 返回 ${response.status}`);
  }
  return payload;
}

function handleWorkerLine(line) {
  if (line === "") {
    return;
  }
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }
  if (event.event === "progress" && activeContext !== null) {
    activeContext.progress({
      stage: "sampling",
      completed: Number(event.completed) || 0,
      total: Number(event.total) || 0,
      detail: "OpenVINO 采样中",
    });
  }
  if (event.event === "preview" && activeContext !== null && typeof event.image === "string") {
    activeContext.preview(event.image, "image/png");
  }
}

function readStdout(chunk) {
  stdoutBuffer += chunk;
  const lines = stdoutBuffer.split(/\r?\n/);
  stdoutBuffer = lines.pop() ?? "";
  for (const line of lines) {
    handleWorkerLine(line);
  }
}

export async function ensure(context = null) {
  requireEngine(engineId);
  const existing = await probe();
  if (existing !== null) {
    if (startedRevision !== -1 && startedRevision !== currentDirectoryRevision()) {
      stop();
    } else {
      return existing;
    }
  }
  if (serverProcess !== null) {
    return await waitForServer({
      label: "OpenVINO",
      probe,
      timeoutMs: START_TIMEOUT_MS,
      intervalMs: 500,
      cancelled: () => context?.cancelled || serverProcess === null,
      onCancel: stop,
      cancelMessage: "OpenVINO 启动已停止",
    });
  }
  mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  stderrLog = openSync(LOG_FILE, "w");
  startedRevision = currentDirectoryRevision();
  serverProcess = spawn(
    pythonExecutable(),
    [WORKER, "--port", String(PORT), "--models-root", openvinoModelRoot(), "--device", device()],
    { cwd: path.dirname(WORKER), windowsHide: true, stdio: ["ignore", "pipe", stderrLog] },
  );
  serverProcess.stdout.setEncoding("utf8");
  serverProcess.stdout.on("data", readStdout);
  serverProcess.on("error", (error) => {
    console.error(`OpenVINO 启动失败：${error.message}`);
    serverProcess = null;
  });
  serverProcess.on("exit", () => {
    serverProcess = null;
  });
  try {
    return await waitForServer({
      label: "OpenVINO",
      probe,
      timeoutMs: START_TIMEOUT_MS,
      intervalMs: 500,
      cancelled: () => context?.cancelled || serverProcess === null,
      onCancel: stop,
      cancelMessage: "OpenVINO 启动已停止",
    });
  } finally {
    if (stderrLog !== null) {
      closeSync(stderrLog);
      stderrLog = null;
    }
  }
}

export function stop() {
  loadedPresetId = null;
  activeContext = null;
  startedRevision = -1;
  if (serverProcess !== null) {
    serverProcess.kill();
    serverProcess = null;
  }
  const owner = portOwnerPid(PORT, "openvino_worker.py");
  if (owner !== null) {
    killTree(owner);
  }
}

export async function start(preset = null) {
  await load(preset, null);
}

export async function load(preset = null, context = null) {
  if (preset !== null && preset.channel !== channel) {
    throw new Error("当前模型不走 OpenVINO 通道，请选择 OpenVINO 模型");
  }
  const health = await ensure(context);
  if (preset !== null) {
    if (context !== null) {
      context.progress({ stage: "loading", completed: 0, total: 1, detail: "装载 OpenVINO 模型" });
    }
    await request("/load", {
      model: openvinoModelPath(preset.config.model),
      kind: preset.config.kind === "inpaint" ? "inpaint" : "text",
      device: device(),
    }, 300000);
    loadedPresetId = preset.id;
  }
  if (context !== null) {
    context.progress({ stage: "ready", completed: 1, total: 1, detail: "OpenVINO 就绪" });
  }
  return health;
}

export async function unload() {
  loadedPresetId = null;
  if (serverProcess !== null) {
    await request("/unload", {}, 30000).catch(() => {});
  }
}

export async function runtime() {
  const health = await probe();
  return {
    running: health !== null,
    presetId: loadedPresetId,
    device: health?.device ?? device(),
    devices: health?.devices ?? [],
  };
}

export function accelerationProfile() {
  const configured = device();
  return {
    backend: "openvino",
    backendLabel: `OpenVINO GenAI · ${configured}`,
    device: configured,
  };
}

export async function generate(preset, options, context) {
  const references = Array.isArray(options.references) ? options.references : [];
  const mask = typeof options.mask === "string" && options.mask !== "";
  const kind = mask ? "inpaint" : references.length > 0 ? "image" : "text";
  context.progress({ stage: "loading", completed: 0, total: 0, detail: "启动 OpenVINO" });
  await ensure(context);
  if (context.cancelled) {
    throw new Error("作业已取消");
  }
  activeContext = context;
  context.external("openvino", () => {
    stop();
  });
  context.progress({ stage: "loading", completed: 0, total: 0, detail: "装载模型与编码提示词" });
  const body = {
    model: openvinoModelPath(preset.config.model),
    kind,
    device: device(),
    prompt: options.prompt,
    negative_prompt: options.negativePrompt ?? "",
    width: options.width,
    height: options.height,
    steps: options.steps,
    guidance: options.cfgScale,
    batch: options.batchSize ?? 1,
    seed: options.seed,
    strength: options.strength,
    preview: options.preview === true,
  };
  if (kind !== "text") {
    body.image = references[0];
  }
  if (kind === "inpaint") {
    body.mask = mask;
  }
  try {
    const payload = await request("/generate", body);
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    const images = Array.isArray(payload.images) ? payload.images.filter((item) => typeof item === "string") : [];
    if (images.length === 0) {
      throw new Error("OpenVINO 没有返回图片");
    }
    loadedPresetId = preset.id;
    return { images };
  } catch (error) {
    if (context.cancelled || error.name === "AbortError") {
      throw new Error("作业已取消");
    }
    throw error;
  } finally {
    activeContext = null;
  }
}
