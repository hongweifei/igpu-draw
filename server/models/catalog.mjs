// 模型目录：预设合并、通道能力与请求校验。
//
// 预设数据按来源拆分到 presets 目录；这里负责组合内置、在线、按需与用户模型，
// 并给出前端选择器需要的统一视图。

import { channelPriority, compareByChannel, hardwareProfile } from "../core/hardware.mjs";
import { installedCheckpointPresets } from "./installed-checkpoints.mjs";
import { comfyuiRecipePresets } from "./comfyui-recipes.mjs";
import { customPresets } from "./custom.mjs";
import { CHANNELS, channelLabel, findChannel, presetModelId, presetModelLabel, promptStyleLabel } from "./channels.mjs";
import { VIGENFLOW_PRESETS } from "./presets/vigenflow.mjs";
import { ryzenAiPresets } from "./presets/ryzenai.mjs";
import { onlineGenerationPresets } from "./presets/online.mjs";
import { openvinoPresets } from "./presets/openvino.mjs";
import { thenoisePresets } from "./presets/thenoise.mjs";
import { remotePresets } from "../nodes/presets.mjs";

export { channelLabel, presetModelId, presetModelLabel, promptStyleLabel } from "./channels.mjs";

function localPreset(preset) {
  return {
    ...preset,
    nodeId: "local",
    nodeName: "本机",
    nodeLocal: true,
    local: true,
    forwardDepth: 0,
  };
}

// 内置预设、在线模型、远程节点与用户自定义模型合并后的完整目录。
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
  const local = [
    ...VIGENFLOW_PRESETS,
    ...thenoisePresets(),
    ...ryzenAiPresets(),
    ...openvinoPresets(),
    ...comfyuiRecipePresets(),
    ...onlineGenerationPresets(),
    ...custom,
    ...installed,
  ].map(localPreset);
  const presets = [...local, ...remotePresets()];
  const ids = new Set();
  for (const preset of presets) {
    if (ids.has(preset.id)) {
      throw new Error(`预设标识重复：${preset.id}`);
    }
    ids.add(preset.id);
  }
  return presets;
}

// 当前 VigenFlow 模型接收的基础模型；站点下载用它判定能否注册。
export function siteBaseModelsForModel(model) {
  const preset = allPresets().find(
    (item) => item.nodeId === "local"
      && item.channel === "npu"
      && (item.config.model === model || item.config.editModel === model),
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
  if (preset.nodeLocal === false) {
    return preset.mask === true;
  }
  if (preset.channel === "comfyui") {
    return preset.config.inpaint !== undefined;
  }
  if (preset.channel === "openvino") {
    return preset.config.mask === true;
  }
  return findChannel(preset.channel)?.mask === true;
}

export function presetLoraLimit(preset) {
  if (Number.isInteger(preset.loraLimit)) {
    return preset.loraLimit;
  }
  return findChannel(preset.channel)?.loras ?? 0;
}

// 通道在当前预设上能接收的参考图张数。
export function presetReferenceLimit(preset) {
  if (preset.nodeLocal === false) {
    return Number(preset.referenceLimit ?? preset.remote?.referenceLimit) || 0;
  }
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
  if (preset.channel === "online") {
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

const COMMON_RESOLUTIONS = [
  [512, 512],
  [640, 640],
  [768, 768],
  [1024, 1024],
  [1280, 1280],
  [1536, 1536],
  [768, 512],
  [1024, 768],
  [1152, 768],
  [1280, 960],
  [1536, 1152],
  [1024, 576],
  [1280, 720],
  [1536, 864],
  [576, 1024],
  [512, 768],
  [768, 1024],
  [768, 1152],
  [960, 1280],
  [1152, 1536],
  [720, 1280],
  [864, 1536],
];

function alignedSize(value, multiple) {
  const step = Math.max(1, multiple);
  return Math.max(step, Math.round(value / step) * step);
}

// 界面快捷尺寸：显式清单优先，其余模型按默认尺寸、倍数与推荐上限生成常用比例。
export function resolutionOptions(preset) {
  if (Array.isArray(preset.sizes) && preset.sizes.length > 0) {
    return [...new Set(preset.sizes)];
  }
  const width = Number(preset.width) || 1024;
  const height = Number(preset.height) || 1024;
  if (preset.fixedSize === true) {
    return [`${width}x${height}`];
  }
  const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
  const minimum = Math.max(1, Number(preset.minSize) || 64);
  const maximum = Math.max(width, height, Number(preset.maxSize) || 2048);
  const options = new Set([`${width}x${height}`]);
  if (preset.minSize !== undefined) {
    const minimumSquare = alignedSize(minimum, multiple);
    if (minimumSquare <= maximum) {
      options.add(`${minimumSquare}x${minimumSquare}`);
    }
  }
  for (const [candidateWidth, candidateHeight] of COMMON_RESOLUTIONS) {
    const nextWidth = alignedSize(candidateWidth, multiple);
    const nextHeight = alignedSize(candidateHeight, multiple);
    if (nextWidth < minimum || nextHeight < minimum || nextWidth > maximum || nextHeight > maximum) {
      continue;
    }
    options.add(`${nextWidth}x${nextHeight}`);
  }
  return [...options];
}

// 分辨率校验：宽高必须是整数、满足最小尺寸与倍数，并符合固定尺寸或官方清单。
export function resolutionRejection(preset, width, height) {
  const nextWidth = Number(width);
  const nextHeight = Number(height);
  if (!Number.isInteger(nextWidth) || !Number.isInteger(nextHeight) || nextWidth <= 0 || nextHeight <= 0) {
    return "宽高需要是正整数";
  }
  const minimum = Number(preset.minSize) || 64;
  if (nextWidth < minimum || nextHeight < minimum) {
    return `最小尺寸为 ${minimum} × ${minimum}`;
  }
  const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
  if (nextWidth % multiple !== 0 || nextHeight % multiple !== 0) {
    return `宽高需要是 ${multiple} 的倍数`;
  }
  if (preset.fixedSize === true && (nextWidth !== preset.width || nextHeight !== preset.height)) {
    return `固定使用 ${preset.width} × ${preset.height}`;
  }
  if (Array.isArray(preset.sizes) && !preset.sizes.includes(`${nextWidth}x${nextHeight}`)) {
    return `不接受 ${nextWidth} × ${nextHeight}，请选择支持的尺寸`;
  }
  return "";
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
  if (options.mode === "edits" && references === 0) {
    return "图生图需要一张参考图";
  }
  const batchSize = Number(options.batchSize ?? 1);
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 8) {
    return "图片数量需要是 1 到 8 的整数";
  }
  if (preset.fixedBatch === true && batchSize !== 1) {
    return "每次只生成一张图片";
  }
  if (preset.upscale === true && Number(options.width) !== Number(options.height)) {
    return "放大输出需要是正方形";
  }
  const sizeReason = resolutionRejection(preset, options.width, options.height);
  if (sizeReason !== "") {
    return sizeReason;
  }
  if (preset.requiresReference === true && references === 0) {
    return "需要一张参考图";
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
      forwardDepth: Number.isInteger(preset.forwardDepth) && preset.forwardDepth > 0
        ? preset.forwardDepth
        : 0,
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
      sizeOptions: resolutionOptions(preset),
      fixedSize: preset.fixedSize === true,
      onDemand: preset.onDemand === true,
      channel: preset.channel,
      siteBaseModels: preset.siteBaseModels ?? [],
      channelLabel: channelLabel(preset.channel),
      referenceLimit: presetReferenceLimit(preset),
      referenceTokenLimit: Number(preset.referenceTokenLimit) || 0,
      requiresReference: preset.requiresReference === true,
      promptRequired: preset.promptRequired !== false,
      upscale: preset.upscale === true,
      mask: presetSupportsMask(preset),
      loraLimit: presetLoraLimit(preset),
      custom: preset.custom === true,
      npu: preset.npu ?? (preset.channel === "npu" ? preset.config : null),
      online: preset.online ?? null,
      remote: preset.remote ?? null,
      nodeId: preset.nodeId ?? "local",
      nodeName: preset.nodeName ?? "本机",
      nodeLocal: preset.nodeLocal !== false,
      local: preset.nodeLocal !== false,
      node: {
        id: preset.nodeId ?? "local",
        name: preset.nodeName ?? "本机",
        local: preset.nodeLocal !== false,
        online: preset.nodeLocal === false ? preset.remote?.online === true : true,
      },
      fixedBatch: preset.fixedBatch === true,
    })),
    channels,
    hardware,
    backend,
  };
}
