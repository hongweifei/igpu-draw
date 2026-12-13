// 模型目录：预设合并、通道能力与请求校验。
//
// 预设数据按来源拆分到 presets 目录；这里负责组合内置、外部、按需与用户模型，
// 并给出前端选择器需要的统一视图。

import { channelPriority, compareByChannel, hardwareProfile } from "../core/hardware.mjs";
import { installedCheckpointPresets } from "./installed-checkpoints.mjs";
import { comfyuiRecipePresets } from "./comfyui-recipes.mjs";
import { customPresets } from "./custom.mjs";
import { CHANNELS, channelLabel, findChannel, presetModelId, presetModelLabel, promptStyleLabel } from "./channels.mjs";
import { PRESETS } from "./presets/local.mjs";
import { ryzenAiPresets } from "./presets/ryzenai.mjs";
import { externalGenerationPresets } from "./presets/external.mjs";
import { openvinoPresets } from "./presets/openvino.mjs";
import { thenoisePresets } from "./presets/thenoise.mjs";

export { PRESETS } from "./presets/local.mjs";
export { channelLabel, presetModelId, presetModelLabel, promptStyleLabel } from "./channels.mjs";

// 内置预设、外部模型与用户自定义模型合并后的完整目录。
export function allPresets() {
  const custom = customPresets();
  const attached = new Set(
    custom
      .filter((preset) => preset.channel === "comfyui" && preset.config.checkpoint !== undefined)
      .map((preset) => preset.config.checkpoint),
  );
  const installed = installedCheckpointPresets().filter(
    (preset) => !attached.has(preset.config.checkpoint),
  );
  return [...PRESETS, ...thenoisePresets(), ...ryzenAiPresets(), ...openvinoPresets(), ...comfyuiRecipePresets(), ...externalGenerationPresets(), ...custom, ...installed];
}

// 当前 VigenFlow 模型接收的基础模型；站点下载用它判定能否注册。
export function siteBaseModelsForModel(model) {
  const preset = allPresets().find(
    (item) => item.channel === "npu" && (item.config.model === model || item.config.editModel === model),
  );
  return preset?.siteBaseModels ?? [];
}

export function findPreset(id) {
  if (typeof id !== "string" || id === "") {
    throw new Error("缺少模型标识");
  }
  const preset = allPresets().find((item) => item.id === id);
  if (preset === undefined) {
    throw new Error(`未知的模型标识：${id}`);
  }
  return preset;
}

function presetSupportsMask(preset) {
  if (preset.channel === "comfyui") {
    return preset.config.inpaint !== undefined;
  }
  if (preset.channel === "openvino") {
    return preset.config.mask === true;
  }
  return findChannel(preset.channel)?.mask === true;
}

export function presetLoraLimit(preset) {
  return findChannel(preset.channel)?.loras ?? 0;
}

// 通道在当前预设上能接收的参考图张数。
export function presetReferenceLimit(preset) {
  const channel = findChannel(preset.channel);
  const config = preset.config;
  if (preset.channel === "npu") {
    if (config.editModel === undefined) {
      return 0;
    }
    return config.referenceLimit ?? channel.references;
  }
  if (preset.channel === "comfyui") {
    return config.referenceEdit === undefined && config.inpaint === undefined ? 0 : channel.references;
  }
  if (preset.channel === "thenoise") {
    return config.edit === true ? channel.references : 0;
  }
  if (preset.channel === "sd-cpp") {
    return config.nativeReferences === true ? channel.references : 1;
  }
  if (preset.channel === "external") {
    return config.referenceLimit ?? 0;
  }
  if (preset.channel === "ryzenai") {
    return config.referenceLimit ?? 0;
  }
  if (preset.channel === "openvino") {
    return config.referenceLimit ?? 1;
  }
  return 0;
}

// 请求在当前预设上不可行的原因；可行时返回空字符串。
export function requestRejection(preset, options) {
  const references = Array.isArray(options.references) ? options.references.length : 0;
  const mask = typeof options.mask === "string" && options.mask !== "";
  if (mask && !presetSupportsMask(preset)) {
    return "不支持蒙版";
  }
  if (mask && references === 0) {
    return "局部重绘需要一张参考图";
  }
  const width = Number(options.width);
  const height = Number(options.height);
  if (preset.minSize !== undefined && Number.isFinite(width) && Number.isFinite(height)
    && (width < preset.minSize || height < preset.minSize)) {
    return `最小尺寸为 ${preset.minSize} × ${preset.minSize}`;
  }
  if (preset.channel === "ryzenai" && Array.isArray(preset.sizes)) {
    const size = `${options.width}x${options.height}`;
    if (!preset.sizes.includes(size)) {
      return `不接受 ${size}，改用 GenAI-SD 支持的分辨率`;
    }
  }
  if (references === 0) {
    return "";
  }
  const limit = presetReferenceLimit(preset);
  if (references > limit) {
    return `最多接收 ${limit} 张参考图，本次有 ${references} 张`;
  }
  return "";
}

// 目录视图：模型、通道与后端信息一次性交给前端，避免前端自行推断能力。
export function catalogView(backend) {
  const hardware = hardwareProfile();
  const presets = [...allPresets()].sort((left, right) => compareByChannel(left, right, hardware));
  const channels = [...CHANNELS].sort((left, right) => channelPriority(left.id, hardware) - channelPriority(right.id, hardware));
  return {
    presets: presets.map((preset) => ({
      id: preset.id,
      label: preset.label,
      note: preset.note,
      recipe: preset.recipe,
      family: preset.family,
      modelId: presetModelId(preset),
      modelLabel: presetModelLabel(preset),
      variant: preset.variant ?? null,
      promptStyle: preset.promptStyle,
      promptStyleLabel: promptStyleLabel(preset.promptStyle),
      steps: preset.steps,
      cfgScale: preset.cfgScale,
      width: preset.width,
      height: preset.height,
      sizeMultiple: preset.sizeMultiple,
      minSize: preset.minSize ?? null,
      maxSize: preset.maxSize ?? null,
      stepsOptions: preset.stepsOptions ?? null,
      sizes: preset.sizes ?? null,
      fixedSize: preset.fixedSize === true,
      onDemand: preset.onDemand === true,
      channel: preset.channel,
      siteBaseModels: preset.siteBaseModels ?? [],
      channelLabel: channelLabel(preset.channel),
      referenceLimit: presetReferenceLimit(preset),
      mask: presetSupportsMask(preset),
      loraLimit: presetLoraLimit(preset),
      custom: preset.custom === true,
      npu: preset.channel === "npu" ? preset.config : null,
      external: preset.external ?? null,
      fixedBatch: preset.fixedBatch === true,
    })),
    channels,
    hardware,
    backend,
  };
}
