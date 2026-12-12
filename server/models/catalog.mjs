import { findEngine, locateEngine } from "../engines/registry.mjs";
import { installedCheckpointPresets } from "./installed-checkpoints.mjs";
import { customPresets } from "./custom.mjs";
import { externalModelsView } from "./external.mjs";

// 模型目录：通道能力、预设与请求校验。
//
// 每个预设挂载一条通道，通道在启动时由预设声明，不存在运行时切换。
// 通道能力（参考图张数、蒙版、LoRA 数量与图像预览）由通道与预设共同决定：
// 参考图通道需要预设提供编辑用的权重或工作流，缺了就不接收参考图。

const CHANNELS = [
  {
    id: "npu",
    label: "VigenFlow（NPU）",
    note: "NPU 加速，LoRA 资源最丰富，原生参考图编辑",
    references: 10,
    mask: false,
    loras: 8,
    preview: false,
  },
  {
    id: "ryzenai",
    label: "Ryzen AI（NPU）",
    note: "AMD NPU 官方 GenAI-SD，按需下载模型并运行",
    references: 4,
    mask: false,
    loras: 0,
    preview: false,
  },
  {
    id: "thenoise",
    label: "TheNoise",
    note: "ROCm / CUDA 指令式编辑，参考图一次送入",
    references: 4,
    mask: false,
    loras: 8,
    preview: false,
  },
  {
    id: "comfyui",
    label: "ComfyUI",
    note: "节点化工作流，动态显存，可扩展控制与放大",
    references: 1,
    mask: false,
    loras: 8,
    preview: true,
  },
  {
    id: "sd-cpp",
    label: "stable-diffusion.cpp",
    note: "本地权重推理，参考图、蒙版与 LoRA 齐全",
    references: 4,
    mask: true,
    loras: 8,
    preview: true,
  },
  {
    id: "external",
    label: "外部模型",
    note: "统一外部模型配置中的图片或视频生成模型",
    references: 1,
    mask: false,
    loras: 0,
    preview: false,
  },
];

function findChannel(id) {
  return CHANNELS.find((channel) => channel.id === id) ?? null;
}

export function channelLabel(id) {
  return findChannel(id)?.label ?? id;
}

const PROMPT_STYLE_LABELS = { tags: "标签式", natural: "自然语言" };

export function promptStyleLabel(style) {
  return PROMPT_STYLE_LABELS[style] ?? PROMPT_STYLE_LABELS.natural;
}

// 模型是用户选择的单位，预设是模型下的一种运行方式。
export function presetModelId(preset) {
  if (typeof preset.modelId === "string" && preset.modelId !== "") {
    return preset.modelId;
  }
  if (typeof preset.family === "string" && preset.family !== "") {
    return `family:${preset.family}`;
  }
  return `preset:${preset.id}`;
}

export function presetModelLabel(preset) {
  if (typeof preset.family === "string" && preset.family !== "") {
    return preset.family;
  }
  return preset.label;
}

export const PRESETS = [
  {
    id: "anima-turbo-512",
    label: "Anima Turbo（TheNoise）",
    note: "小图最快，512 约 23 秒",
    recipe: "anima",
    modelId: "anima-turbo",
    family: "Anima Turbo",
    promptStyle: "tags",
    steps: 8,
    cfgScale: 1,
    width: 512,
    height: 512,
    sizeMultiple: 8,
    maxSize: 512,
    channel: "thenoise",
    siteBaseModels: ["Anima"],
    config: {
      dit: "diffusion_models/anima-turbo-v1.2b.safetensors",
      vae: "vae/qwen_image_vae.safetensors",
      textEncoder: "text_encoders/qwen_3_06b_base.safetensors",
      edit: false,
    },
  },
  {
    id: "anima-turbo-comfyui",
    label: "Anima Turbo（ComfyUI）",
    note: "默认 512，可放大到 1536 做控制图",
    recipe: "anima",
    modelId: "anima-turbo",
    family: "Anima Turbo",
    promptStyle: "tags",
    steps: 8,
    cfgScale: 1,
    width: 512,
    height: 512,
    sizeMultiple: 16,
    maxSize: 1536,
    channel: "comfyui",
    siteBaseModels: ["Anima"],
    config: {
      unet: "anima-turbo-v1.2b.safetensors",
      clip: "qwen_3_06b_base.safetensors",
      vae: "qwen_image_vae.safetensors",
      textToImage: "anima-turbo-text-to-image.json",
    },
  },
  {
    id: "flux2-klein-4b",
    label: "FLUX.2 Klein 4B（VigenFlow）",
    note: "写实照片与文字排版，默认 512，四步蒸馏",
    recipe: "flux2-klein-4b",
    modelId: "flux2-klein-4b",
    family: "FLUX.2 Klein 4B",
    promptStyle: "natural",
    steps: 4,
    cfgScale: 1,
    width: 512,
    height: 512,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [4],
    channel: "npu",
    siteBaseModels: ["Flux.2 Klein 4B-base", "Flux.2 Klein 4B"],
    config: {
      model: "flux2-klein-4B",
      editModel: "flux2-klein-4B-edit",
      referenceLimit: 4,
    },
  },
  {
    id: "flux2-klein-4b-comfyui",
    label: "FLUX.2 Klein 4B（ComfyUI）",
    note: "节点化工作流，参考潜变量编辑",
    recipe: "flux2-klein-4b",
    modelId: "flux2-klein-4b",
    family: "FLUX.2 Klein 4B",
    promptStyle: "natural",
    steps: 4,
    cfgScale: 1,
    width: 512,
    height: 512,
    sizeMultiple: 16,
    stepsOptions: [4],
    channel: "comfyui",
    siteBaseModels: ["Flux.2 Klein 4B-base", "Flux.2 Klein 4B"],
    config: {
      unet: "flux-2-klein-4b.safetensors",
      clip: "qwen_3_4b.safetensors",
      vae: "flux2-vae.safetensors",
      textToImage: "flux2-klein-text-to-image.json",
      referenceEdit: "flux2-klein-reference-edit.json",
    },
  },
  {
    id: "z-image-turbo",
    label: "Z-Image Turbo（VigenFlow）",
    note: "写实与插画，四步蒸馏",
    recipe: "z-image-turbo",
    modelId: "z-image-turbo",
    family: "Z-Image Turbo",
    promptStyle: "natural",
    steps: 4,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [4, 8],
    channel: "npu",
    siteBaseModels: ["Z-Image Turbo", "Z-Image"],
    config: {
      model: "z-image-turbo",
    },
  },
  {
    id: "flux1-schnell",
    label: "FLUX.1 schnell（VigenFlow）",
    note: "经典 FLUX 快速版，四步蒸馏",
    recipe: "flux1-schnell",
    modelId: "flux1-schnell",
    family: "FLUX.1 schnell",
    promptStyle: "natural",
    steps: 4,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [4],
    channel: "npu",
    siteBaseModels: ["Flux.1 S"],
    config: {
      model: "flux1-schnell",
    },
  },
  {
    id: "krea2-turbo",
    label: "Krea 2 Turbo（VigenFlow）",
    note: "Krea 2 Turbo，八步生成",
    recipe: "krea2-turbo",
    modelId: "krea2-turbo",
    family: "Krea 2 Turbo",
    promptStyle: "natural",
    steps: 8,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [8],
    channel: "npu",
    siteBaseModels: ["Krea 2 Turbo"],
    config: {
      model: "krea2-turbo",
    },
  },
  {
    id: "qwen-image-2.1-turbo",
    label: "Qwen Image 2.1 Turbo（VigenFlow）",
    note: "Qwen Image 2.1 Turbo，支持参考图编辑",
    recipe: "qwen-image-2.1-turbo",
    modelId: "qwen-image-2.1-turbo",
    family: "Qwen Image 2.1 Turbo",
    promptStyle: "natural",
    steps: 8,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [8],
    channel: "npu",
    siteBaseModels: ["Qwen 2.1", "Qwen"],
    config: {
      model: "qwen-image-2.1-turbo",
      editModel: "qwen-image-2.1-turbo-edit",
      referenceLimit: 10,
    },
  },
  {
    id: "flux3-image-klein",
    label: "FLUX.3 Image Klein（VigenFlow）",
    note: "FLUX.3 Image Klein，支持参考图编辑",
    recipe: "flux3-image-klein",
    modelId: "flux3-image-klein",
    family: "FLUX.3 Image Klein",
    promptStyle: "natural",
    steps: 16,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [16],
    channel: "npu",
    siteBaseModels: ["Flux.3 Klein", "Flux.3 Image Klein"],
    config: {
      model: "flux3-image-klein",
      editModel: "flux3-image-klein-edit",
      referenceLimit: 10,
    },
  },
  {
    id: "moss-image-sft",
    label: "MOSS Image SFT（VigenFlow）",
    note: "默认 turbo4 四步；未启用 LoRA 时为 50 步，最小尺寸 256",
    recipe: "moss-image-sft",
    modelId: "moss-image-sft",
    family: "MOSS Image SFT",
    promptStyle: "natural",
    steps: 4,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    minSize: 256,
    maxSize: 2048,
    stepsOptions: [4, 6, 8, 25, 50],
    channel: "npu",
    siteBaseModels: ["MOSS Image"],
    config: {
      model: "moss-image-sft",
    },
  },
];

// Ryzen AI 的动态分辨率取自 GenAI-SD 的 dynamic_shape_20x.json。
const RYZENAI_DYNAMIC_SIZES = [
  "512x512",
  "640x640",
  "768x768",
  "1024x1024",
  "512x384",
  "640x480",
  "768x576",
  "1024x768",
  "384x512",
  "480x640",
  "576x768",
  "768x1024",
  "512x288",
  "640x384",
  "768x448",
  "1024x576",
  "288x512",
  "384x640",
  "448x768",
  "576x1024",
];

function ryzenAiPreset(definition) {
  return {
    channel: "ryzenai",
    onDemand: true,
    weightsReady: true,
    siteBaseModels: [],
    promptStyle: "natural",
    sizeMultiple: 32,
    maxSize: 1024,
    ...definition,
  };
}

const RYZENAI_PRESETS = [
  ryzenAiPreset({
    id: "ryzenai-sd15",
    label: "SD 1.5（Ryzen AI）",
    note: "经典 512 模型，官方 NPU 量化权重",
    recipe: "sd15",
    modelId: "sd15",
    family: "SD 1.5",
    promptStyle: "tags",
    steps: 20,
    cfgScale: 7.5,
    width: 512,
    height: 512,
    maxSize: 512,
    sizes: ["512x512"],
    fixedSize: true,
    config: { modelId: "amd/stable-diffusion-1.5-amdnpu" },
  }),
  ryzenAiPreset({
    id: "ryzenai-sd-turbo",
    label: "SD Turbo（Ryzen AI）",
    note: "一步蒸馏速度优先，512 固定尺寸",
    recipe: "sd-turbo",
    modelId: "sd-turbo",
    family: "SD Turbo",
    steps: 1,
    cfgScale: 0,
    width: 512,
    height: 512,
    maxSize: 512,
    sizes: ["512x512"],
    fixedSize: true,
    stepsOptions: [1, 2, 4],
    config: { modelId: "amd/sd-turbo-amdnpu" },
  }),
  ryzenAiPreset({
    id: "ryzenai-sdxl-base",
    label: "SDXL Base（Ryzen AI）",
    note: "SDXL 基础模型，多步高质量，支持动态分辨率",
    recipe: "sdxl",
    modelId: "sdxl-base",
    family: "SDXL Base",
    steps: 30,
    cfgScale: 7.5,
    width: 1024,
    height: 1024,
    sizes: RYZENAI_DYNAMIC_SIZES,
    config: { modelId: "amd/sdxl-base-amdnpu", dynamic: true },
  }),
  ryzenAiPreset({
    id: "ryzenai-sdxl-turbo",
    label: "SDXL Turbo（Ryzen AI）",
    note: "四步蒸馏，默认 512，可切横竖版",
    recipe: "sdxl-turbo",
    modelId: "sdxl-turbo",
    family: "SDXL Turbo",
    steps: 4,
    cfgScale: 0,
    width: 512,
    height: 512,
    sizes: RYZENAI_DYNAMIC_SIZES,
    stepsOptions: [4],
    config: { modelId: "amd/sdxl-turbo-amdnpu", dynamic: true },
  }),
  ryzenAiPreset({
    id: "ryzenai-playground-2.5",
    label: "Playground 2.5（Ryzen AI）",
    note: "审美向 SDXL 变体，动态分辨率",
    recipe: "playground-2.5",
    modelId: "playground-2.5",
    family: "Playground 2.5",
    steps: 30,
    cfgScale: 3,
    width: 1024,
    height: 1024,
    sizes: RYZENAI_DYNAMIC_SIZES,
    config: { modelId: "amd/playground-v2.5-1024px-aesthetic-amdnpu", dynamic: true },
  }),
  ryzenAiPreset({
    id: "ryzenai-ssd-1b",
    label: "SSD-1B（Ryzen AI）",
    note: "紧凑 SDXL 变体，1024 固定尺寸",
    recipe: "ssd-1b",
    modelId: "ssd-1b",
    family: "SSD-1B",
    steps: 30,
    cfgScale: 7.5,
    width: 1024,
    height: 1024,
    sizes: ["1024x1024"],
    fixedSize: true,
    config: { modelId: "amd/SSD-1B-amdnpu" },
  }),
  ryzenAiPreset({
    id: "ryzenai-dreamshaper-xl",
    label: "DreamShaper XL Lightning（Ryzen AI）",
    note: "六步蒸馏，插画与写实兼顾，动态分辨率",
    recipe: "dreamshaper-xl",
    modelId: "dreamshaper-xl",
    family: "DreamShaper XL Lightning",
    steps: 6,
    cfgScale: 7.5,
    width: 1024,
    height: 1024,
    sizes: RYZENAI_DYNAMIC_SIZES,
    stepsOptions: [6, 8],
    config: { modelId: "amd/dreamshaper-xl-lightning-amdnpu", dynamic: true },
  }),
  ryzenAiPreset({
    id: "ryzenai-segmind-vega",
    label: "Segmind Vega（Ryzen AI）",
    note: "1024 固定尺寸，支持参考图重绘",
    recipe: "segmind-vega",
    modelId: "segmind-vega",
    family: "Segmind Vega",
    steps: 30,
    cfgScale: 7.5,
    width: 1024,
    height: 1024,
    sizes: ["1024x1024"],
    fixedSize: true,
    config: { modelId: "amd/segmind-vega-amdnpu", imageToImage: true, referenceLimit: 1 },
  }),
  ryzenAiPreset({
    id: "ryzenai-sd35-medium",
    label: "SD3.5 Medium（Ryzen AI）",
    note: "MM-DiT 排版能力，八步优化，动态分辨率",
    recipe: "sd3.5",
    modelId: "sd3.5-medium",
    family: "SD3.5 Medium",
    steps: 8,
    cfgScale: 4.5,
    width: 1024,
    height: 1024,
    sizes: RYZENAI_DYNAMIC_SIZES,
    config: {
      modelId: "amd/stable-diffusion-3.5-medium-amdnpu",
      dynamic: true,
      controlnetNone: true,
      optimize: true,
    },
  }),
  ryzenAiPreset({
    id: "ryzenai-flux1-schnell",
    label: "FLUX.1 schnell（Ryzen AI）",
    note: "四步蒸馏，动态分辨率",
    recipe: "flux1-schnell",
    modelId: "flux1-schnell",
    family: "FLUX.1 schnell",
    steps: 4,
    cfgScale: 0,
    width: 1024,
    height: 1024,
    sizes: RYZENAI_DYNAMIC_SIZES,
    stepsOptions: [4],
    config: { modelId: "amd/FLUX.1-schnell-amdnpu", dynamic: true },
  }),
  ryzenAiPreset({
    id: "ryzenai-flux2-klein",
    label: "FLUX.2 Klein 4B（Ryzen AI）",
    note: "四步蒸馏，1024 固定尺寸，支持多图参考编辑",
    recipe: "flux2-klein-4b",
    modelId: "flux2-klein-4b",
    family: "FLUX.2 Klein 4B",
    steps: 4,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizes: ["1024x1024"],
    fixedSize: true,
    stepsOptions: [4],
    config: { modelId: "amd/FLUX.2-klein-4B-amdnpu", edit: true, referenceLimit: 4 },
  }),
];

function ryzenAiPresets() {
  const engine = findEngine("ryzenai");
  return engine === null || locateEngine(engine) === null ? [] : RYZENAI_PRESETS;
}

const EXTERNAL_OUTPUT_LABELS = { image: "图片", video: "视频" };

function externalGenerationPresets() {
  return externalModelsView().models
    .filter((model) => model.input.includes("text") && (model.output.includes("image") || model.output.includes("video")))
    .map((model) => {
      const output = model.output.includes("image") ? "image" : "video";
      const referenceLimit = model.input.includes("image") ? 1 : 0;
      const inputs = [model.input.includes("text") ? "文本" : "", model.input.includes("image") ? "图片" : ""]
        .filter((item) => item !== "")
        .join("、");
      return {
        id: `external:${model.id}`,
        label: `${model.label}（${model.providerName}）`,
        note: `外部${EXTERNAL_OUTPUT_LABELS[output]} · 输入 ${inputs}`,
        recipe: "external",
        modelId: `external:${model.providerId}`,
        family: model.providerName,
        modelLabel: model.providerName,
        promptStyle: "natural",
        steps: 1,
        cfgScale: 1,
        width: 1024,
        height: 1024,
        sizeMultiple: 64,
        maxSize: 4096,
        stepsOptions: [1],
        channel: "external",
        siteBaseModels: [],
        config: { referenceLimit },
        external: {
          modelId: model.id,
          output,
          providerId: model.providerId,
          providerName: model.providerName,
        },
        fixedBatch: true,
        weightsReady: true,
      };
    });
}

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
  return [...PRESETS, ...ryzenAiPresets(), ...externalGenerationPresets(), ...custom, ...installed];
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
  return findChannel(preset.channel)?.mask === true;
}

export function presetLoraLimit(preset) {
  return findChannel(preset.channel)?.loras ?? 0;
}

// 通道在当前预设上能接收的参考图张数。
function presetReferenceLimit(preset) {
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
  return {
    presets: allPresets().map((preset) => ({
      id: preset.id,
      label: preset.label,
      note: preset.note,
      recipe: preset.recipe,
      family: preset.family,
      modelId: presetModelId(preset),
      modelLabel: presetModelLabel(preset),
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
    channels: CHANNELS,
    backend,
  };
}