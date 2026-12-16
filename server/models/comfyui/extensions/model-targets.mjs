// 加速扩展模型目标：扫描 ComfyUI 检查点，匹配已创建的加速模型与 TensorRT 引擎。
//
// 这里只读取模型文件索引与自定义模型配置，不启动 ComfyUI，也不发起构建任务。

import { existsSync } from "node:fs";
import path from "node:path";
import { customPresets, saveCustomPreset } from "../../custom/index.mjs";
import { rootById } from "../../roots.mjs";
import { walkModelFiles } from "../../scan-sync.mjs";
import { checkpointDirectories } from "../paths.mjs";
import { suggestedModelType } from "./model-meta.mjs";
import { tensorRTEngines } from "./tensorrt-store.mjs";

const CHECKPOINT_EXTENSIONS = new Set([".safetensors", ".ckpt", ".pt", ".pth", ".bin"]);
const MAX_CHECKPOINTS = 200;
const MAX_DEPTH = 4;

export function listCheckpointFiles() {
  let root;
  try {
    root = rootById("comfyui");
  } catch {
    return [];
  }
  const files = [];
  for (const directory of checkpointDirectories(root)) {
    if (!existsSync(directory)) {
      continue;
    }
    walkModelFiles(directory, { maxDepth: MAX_DEPTH, extensions: CHECKPOINT_EXTENSIONS }, ({ relative }) => {
      if (files.length < MAX_CHECKPOINTS) {
        files.push(relative);
      }
    });
  }
  return [...new Set(files)].sort((left, right) => left.localeCompare(right)).slice(0, MAX_CHECKPOINTS);
}

function tensorRTEngineExists(home, engine) {
  if (home === "" || typeof engine !== "string" || engine === "") {
    return false;
  }
  return existsSync(path.join(home, "output", "tensorrt", engine))
    || existsSync(path.join(home, "models", "tensorrt", engine));
}

export function tensorRTEngineFor(home, checkpoint, modelType = "") {
  const entry = tensorRTEngines().find((item) =>
    item.checkpoint === checkpoint
    && (modelType === "" || item.modelType === modelType));
  if (entry === undefined || !tensorRTEngineExists(home, entry.engine)) {
    return null;
  }
  return entry;
}

function acceleratedPresetMap(extensionId) {
  const map = new Map();
  for (const preset of customPresets()) {
    if (
      preset.channel === "comfyui"
      && preset.config?.accelerator === extensionId
      && typeof preset.config.checkpoint === "string"
    ) {
      map.set(preset.config.checkpoint, preset);
    }
  }
  return map;
}

export function checkpointTargets(home, extensionId) {
  const files = listCheckpointFiles();
  const presets = acceleratedPresetMap(extensionId);
  const engines = extensionId === "tensorrt" ? tensorRTEngines() : [];
  return files.map((checkpoint) => {
    const suggested = suggestedModelType(extensionId, checkpoint);
    const engineEntry = extensionId === "tensorrt"
      ? engines.find((item) =>
        item.checkpoint === checkpoint
        && (item.modelType === suggested && tensorRTEngineExists(home, item.engine))) ?? null
      : null;
    const usableEngine = engineEntry !== null
      ? engineEntry
      : extensionId === "tensorrt"
        ? engines.find((item) => item.checkpoint === checkpoint && tensorRTEngineExists(home, item.engine)) ?? null
        : null;
    const preset = presets.get(checkpoint) ?? null;
    return {
      checkpoint,
      label: checkpoint,
      suggestedModelType: suggested,
      modelType: usableEngine?.modelType ?? suggested,
      engine: usableEngine?.engine ?? "",
      accelerated: preset !== null,
      presetId: preset?.id ?? "",
      presetLabel: preset?.label ?? "",
    };
  });
}

const SUFFIX = {
  tensorrt: "TensorRT",
  migraphx: "MIGraphX",
  "rocm-ninodes": "ROCm Ninodes",
};

export async function createAcceleratedPreset(extensionId, checkpoint, options = {}) {
  const suffix = SUFFIX[extensionId];
  if (suffix === undefined) {
    throw new Error(`当前加速扩展不支持创建检查点加速模型：${extensionId}`);
  }
  const existing = customPresets().find((preset) =>
    preset.channel === "comfyui"
    && preset.config?.accelerator === extensionId
    && preset.config.checkpoint === checkpoint) ?? null;
  const stem = path.posix.basename(checkpoint).replace(/\.[^.]+$/, "");
  const base = existing === null
    ? {
      label: `${stem} · ${suffix}`,
      family: stem,
      note: `${suffix} 加速模型`,
      promptStyle: "natural",
      steps: 20,
      cfgScale: 4,
      width: 1024,
      height: 1024,
      sizeMultiple: 16,
      minSize: 64,
      maxSize: 1536,
    }
    : { ...existing };
  delete base.config;
  const input = {
    ...base,
    channel: "comfyui",
    checkpoint,
    accelerator: extensionId,
  };
  if (typeof options.modelType === "string" && options.modelType !== "") {
    input.acceleratorModelType = options.modelType;
  }
  if (extensionId === "tensorrt" && typeof options.engine === "string" && options.engine !== "") {
    input.acceleratorEngine = options.engine;
  }
  if (extensionId === "migraphx" && options.context === true) {
    input.acceleratorContext = true;
  }
  return saveCustomPreset(input);
}
