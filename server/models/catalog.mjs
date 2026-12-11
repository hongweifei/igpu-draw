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
    note: "写实照片与文字排版，四步蒸馏",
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
    note: "MOSS Image SFT，多步高质量",
    recipe: "moss-image-sft",
    modelId: "moss-image-sft",
    family: "MOSS Image SFT",
    promptStyle: "natural",
    steps: 50,
    cfgScale: 1,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
    stepsOptions: [4, 6, 8, 25, 50],
    channel: "npu",
    siteBaseModels: ["MOSS Image"],
    config: {
      model: "moss-image-sft",
    },
  },
];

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
  return [...PRESETS, ...externalGenerationPresets(), ...custom, ...installed];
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
      maxSize: preset.maxSize ?? null,
      stepsOptions: preset.stepsOptions ?? null,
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