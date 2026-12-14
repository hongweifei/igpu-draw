// 推理通道与预设标识的公共定义。

export const CHANNELS = [
  {
    id: "npu",
    label: "VigenFlow（NPU）",
    note: "AMD NPU 加速，LoRA 资源最丰富，原生参考图编辑",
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
    note: "AMD ROCm / NVIDIA CUDA 指令式编辑，参考图一次送入",
    references: 4,
    mask: false,
    loras: 8,
    preview: false,
  },
  {
    id: "comfyui",
    label: "ComfyUI",
    note: "节点化工作流，按 PyTorch 后端使用 CUDA、ROCm、XPU 或 Metal",
    references: 1,
    mask: false,
    loras: 8,
    preview: true,
  },
  {
    id: "sd-cpp",
    label: "stable-diffusion.cpp",
    note: "Vulkan 本地权重推理，AMD、NVIDIA 与 Intel 通用",
    references: 4,
    mask: true,
    loras: 8,
    preview: true,
  },
  {
    id: "openvino",
    label: "OpenVINO GenAI",
    note: "Intel GPU / NPU / CPU 原生推理，加载 OpenVINO IR 模型目录",
    references: 1,
    mask: false,
    loras: 0,
    preview: true,
  },
  {
    id: "online",
    label: "在线模型",
    note: "统一在线模型配置中的图片或视频生成模型",
    references: 1,
    mask: false,
    loras: 0,
    preview: false,
  },
];

// 通道与引擎标识的对应关系：平台支持与就绪状态都按它判断。
export const ENGINE_BY_CHANNEL = {
  thenoise: "thenoise",
  comfyui: "comfyui",
  openvino: "openvino",
  "sd-cpp": "sd-cpp",
  npu: "vigenflow",
  ryzenai: "ryzenai",
};

export function channelEngineId(channel) {
  return ENGINE_BY_CHANNEL[channel] ?? null;
}

export function findChannel(id) {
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
