// 加速模型后台任务：TensorRT 引擎构建、进度状态与完成后自动创建加速模型。
//
// 引擎构建通过 ComfyUI 的 /prompt 提交官方转换节点工作流，等待历史完成后
// 记录引擎文件并保存对应的自定义模型。同一时间只允许一个后台任务运行。

import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import * as comfyui from "../../../backends/comfyui.mjs";
import { sleep } from "../../../core/util.mjs";
import { createAcceleratedPreset } from "./model-targets.mjs";
import { saveTensorRTEngine } from "./tensorrt-store.mjs";

const BUILD_TIMEOUT_MS = 30 * 60 * 1000;
const POLL_MS = 2000;
const MAX_DETAIL = 2000;
const MAX_ERROR = 2000;

function idleTask() {
  return {
    running: false,
    extensionId: "",
    phase: "idle",
    detail: "",
    error: null,
    promptId: "",
    startedAt: 0,
    finishedAt: 0,
  };
}

let taskState = idleTask();

function clampText(value, limit) {
  const text = String(value ?? "");
  return text.length <= limit ? text : `${text.slice(0, 400)}…${text.slice(-(limit - 401))}`;
}

function setTask(patch) {
  taskState = { ...taskState, ...patch };
  if (typeof taskState.detail === "string") {
    taskState.detail = clampText(taskState.detail, MAX_DETAIL);
  }
  if (typeof taskState.error === "string") {
    taskState.error = clampText(taskState.error, MAX_ERROR);
  }
}

export function modelTaskRunning() {
  return taskState.running;
}

export function resetModelTask(extensionId = "") {
  if (taskState.running) {
    return;
  }
  if (extensionId === "" || taskState.extensionId === extensionId) {
    taskState = idleTask();
  }
}

export function modelTaskView(extensionId) {
  if (taskState.extensionId !== extensionId) {
    return { ...idleTask(), extensionId };
  }
  return { ...taskState };
}

function safeSlug(checkpoint) {
  const base = path.posix.basename(checkpoint).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 32);
  const digest = createHash("sha256").update(checkpoint).digest("hex").slice(0, 8);
  return `${base === "" ? "model" : base}-${digest}`;
}

function engineDirectoryFiles(home) {
  const result = [];
  for (const directory of [path.join(home, "output", "tensorrt"), path.join(home, "models", "tensorrt")]) {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".engine")) {
        continue;
      }
      const full = path.join(directory, entry.name);
      let mtime = 0;
      try {
        mtime = statSync(full).mtimeMs;
      } catch {
        continue;
      }
      result.push({ name: entry.name, mtime, output: directory.includes(`${path.sep}output${path.sep}`) });
    }
  }
  return result;
}

function errorMessage(entry) {
  const messages = entry?.status?.messages;
  if (!Array.isArray(messages)) {
    return "";
  }
  const failure = messages.find((message) => Array.isArray(message) && message[0] === "execution_error");
  return typeof failure?.[1]?.exception_message === "string" ? failure[1].exception_message : "";
}

async function waitForPrompt(promptId) {
  const deadline = Date.now() + BUILD_TIMEOUT_MS;
  let lastDetailAt = 0;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const history = await comfyui.apiRequest(`/history/${promptId}`, undefined, 60000);
    const entry = history?.[promptId];
    if (entry !== undefined) {
      const status = entry.status ?? {};
      const failed = status.status_str === "error"
        || (status.completed === false && Array.isArray(status.messages) && status.messages.length > 0);
      if (failed) {
        throw new Error(errorMessage(entry) || "ComfyUI 执行 TensorRT 转换失败");
      }
      if (status.completed === true || status.status_str === "success") {
        return;
      }
    }
    const now = Date.now();
    if (now - lastDetailAt >= 15000) {
      lastDetailAt = now;
      setTask({ detail: "正在构建 TensorRT 引擎，通常需要数分钟，请保持 ComfyUI 运行…" });
    }
  }
  throw new Error("TensorRT 引擎构建超时");
}

function buildWorkflow(checkpoint, filenamePrefix) {
  return {
    "1": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: checkpoint },
    },
    "2": {
      class_type: "DYNAMIC_TRT_MODEL_CONVERSION",
      inputs: {
        model: ["1", 0],
        filename_prefix: filenamePrefix,
        batch_size_min: 1,
        batch_size_opt: 1,
        batch_size_max: 1,
        height_min: 512,
        height_opt: 1024,
        height_max: 1024,
        width_min: 512,
        width_opt: 1024,
        width_max: 1024,
        context_min: 1,
        context_opt: 1,
        context_max: 1,
        num_video_frames: 14,
      },
    },
  };
}

async function runTensorRTBuild(home, checkpoint, modelType) {
  try {
    await comfyui.ensure();
    const objectInfo = await comfyui.apiRequest("/object_info/DYNAMIC_TRT_MODEL_CONVERSION", undefined, 30000);
    if (objectInfo?.DYNAMIC_TRT_MODEL_CONVERSION === undefined) {
      throw new Error("ComfyUI 尚未加载 TensorRT 转换节点，请先安装 TensorRT 扩展并重启 ComfyUI");
    }
    const before = new Set(engineDirectoryFiles(home).map((item) => item.name));
    const slug = safeSlug(checkpoint);
    const prefix = `tensorrt/igpu-${slug}`;
    setTask({ phase: "构建 TensorRT 引擎", detail: "正在提交 TensorRT 引擎构建任务…" });
    const submitted = await comfyui.apiRequest("/prompt", {
      prompt: buildWorkflow(checkpoint, prefix),
      client_id: randomUUID(),
    }, 120000);
    const promptId = typeof submitted?.prompt_id === "string" ? submitted.prompt_id : "";
    if (promptId === "") {
      throw new Error("ComfyUI 未返回 TensorRT 构建任务标识");
    }
    setTask({ promptId, detail: `已提交构建任务：${promptId}` });
    await waitForPrompt(promptId);
    const files = engineDirectoryFiles(home);
    const prefixName = `igpu-${slug}_`;
    const candidates = files
      .filter((item) => !before.has(item.name) && item.name.startsWith(prefixName))
      .sort((left, right) => right.mtime - left.mtime);
    const fallback = files
      .filter((item) => item.name.startsWith(prefixName))
      .sort((left, right) => right.mtime - left.mtime);
    const chosen = candidates[0] ?? fallback[0];
    if (chosen === undefined) {
      throw new Error("TensorRT 引擎构建完成，但输出目录中没有找到 .engine 文件");
    }
    saveTensorRTEngine({
      checkpoint,
      engine: chosen.name,
      modelType,
      builtAt: Date.now(),
    });
    setTask({ phase: "创建加速模型", detail: "正在把 TensorRT 引擎接入 iGPU Draw…" });
    const preset = await createAcceleratedPreset("tensorrt", checkpoint, { modelType, engine: chosen.name });
    setTask({ phase: "完成", detail: `已创建加速模型：${preset.label}`, promptId: "" });
  } catch (error) {
    setTask({ error: error instanceof Error ? error.message : String(error), promptId: "" });
  } finally {
    taskState = { ...taskState, running: false, finishedAt: Date.now() };
  }
}

export function startTensorRTBuild({ home, checkpoint, modelType }) {
  if (taskState.running) {
    throw new Error("已有加速模型任务正在运行，请稍候");
  }
  if (!existsSync(home)) {
    throw new Error("未找到 ComfyUI 安装目录");
  }
  taskState = {
    ...idleTask(),
    running: true,
    extensionId: "tensorrt",
    phase: "准备构建",
    detail: `准备为 ${checkpoint} 构建 TensorRT 引擎…`,
    startedAt: Date.now(),
  };
  void runTensorRTBuild(home, checkpoint, modelType);
}
