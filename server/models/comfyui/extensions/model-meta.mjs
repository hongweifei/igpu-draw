// 加速扩展的模型接入元数据：纯数据与通用匹配逻辑。
//
// 每个扩展声明支持的模型家族、模型接入方式与可选模型类型；扩展目录、自定义
// 模型校验、扩展状态与界面都从这里读取，避免在各处写模型特例。

export const TENSORRT_MODEL_TYPES = [
  { value: "sdxl_base", label: "SDXL Base" },
  { value: "sdxl_refiner", label: "SDXL Refiner" },
  { value: "sd1.x", label: "SD 1.x" },
  { value: "sd2.x-768v", label: "SD 2.x 768 v-prediction" },
  { value: "sd3", label: "SD3" },
  { value: "auraflow", label: "AuraFlow" },
  { value: "flux_dev", label: "FLUX.1 Dev" },
  { value: "flux_schnell", label: "FLUX.1 Schnell" },
  { value: "svd", label: "Stable Video Diffusion" },
];

export const MIGRAPHX_MODEL_TYPES = [
  { value: "sdxl_base", label: "SDXL Base" },
  { value: "sdxl_refiner", label: "SDXL Refiner" },
  { value: "sd1.x", label: "SD 1.x" },
  { value: "sd2.x-768v", label: "SD 2.x 768 v-prediction" },
  { value: "sd3.x", label: "SD3 / SD3.5" },
];

export const CHECKPOINT_ACCELERATORS = new Set(["tensorrt", "migraphx", "rocm-ninodes"]);

export const EXTENSION_MODEL_META = {
  nunchaku: {
    kind: "catalog",
    title: "Nunchaku 模型库",
    detail: "模型库已内置 Nunchaku 官方量化权重，可按 FLUX.1、Qwen-Image、Z-Image Turbo 等系列浏览、下载与申请；Z-Image Turbo 自动配置文生图、图生图与局部重绘的 CLIP、VAE 与专用工作流。",
    supportedModels: ["FLUX.1", "Qwen-Image", "Qwen-Image-Edit", "Z-Image Turbo"],
  },
  tensorrt: {
    kind: "checkpoint",
    action: "tensorrt",
    actionLabel: "TensorRT 加速模型",
    title: "TensorRT 引擎与模型",
    detail: "选择已安装的检查点模型，一键构建 TensorRT 动态引擎并创建加速模型；文生图、图生图与局部重绘都会自动改用 TensorRT 加载器。引擎与显卡、精度和模型绑定，切换显卡后需要重新构建；LoRA 与控制网暂不兼容。",
    supportedModels: ["SD 1.5", "SD 2.1", "SD 3.0", "SDXL / SDXL Turbo", "SVD / SVD-XT", "AuraFlow", "FLUX"],
    modelTypes: TENSORRT_MODEL_TYPES,
  },
  "rocm-ninodes": {
    kind: "checkpoint",
    action: "rocm-ninodes",
    actionLabel: "ROCm Ninodes 加速模型",
    title: "ROCm Ninodes 加速模型",
    detail: "选择检查点模型创建加速模型，文生图、图生图与局部重绘都会自动替换为 ROCm KSampler 与 ROCm VAE 解码节点，不需要单独下载模型权重。",
    supportedModels: ["SD 1.5", "SDXL", "SD3", "FLUX", "Z-Image", "LTX / WAN 等 ROCm 节点工作流"],
  },
  "xdit-comfyui": {
    kind: "external",
    title: "xDiT 模型",
    detail: "xDiT 通过 Hugging Face 仓库 ID 在节点内加载模型，模型缓存在 xDiT 使用的 Hugging Face 缓存目录，不复制到 ComfyUI 模型目录；文生图、图生图与编辑工作流在已导入的 xDiT 工作流中选择对应预设与模型，多 GPU 并行需要配置多个设备。",
    supportedModels: [
      "FLUX / FLUX.2 / FLUX Kontext",
      "Qwen-Image / Qwen-Image-Edit",
      "SD 3.5",
      "Wan 2.1 / Wan 2.2",
      "HunyuanVideo / HunyuanVideo 1.5",
      "LTX 2.5",
      "MiniMax H3",
      "Z-Image / Z-Image Turbo",
    ],
  },
  migraphx: {
    kind: "checkpoint",
    action: "migraphx",
    actionLabel: "MIGraphX 加速模型",
    title: "MIGraphX 编译模型",
    detail: "选择兼容的检查点模型创建加速模型，文生图、图生图与局部重绘都会自动插入 MIGraphX 编译节点并缓存编译产物，不需要单独下载权重。",
    supportedModels: ["SD 1.5", "SD 2.1", "SD 3 / SD 3.5", "SDXL Base / Refiner"],
    modelTypes: MIGRAPHX_MODEL_TYPES,
  },
  "sage-attention": {
    kind: "attention",
    title: "SageAttention 注意力",
    detail: "作用于全部使用注意力计算的 ComfyUI 模型与工作流，不需要单独模型文件；使用 ComfyUI 内置 comfy_kitchen 的 CK 注意力实现，通过按钮一键启用或停用。",
    supportedModels: ["全部 ComfyUI 注意力模型"],
  },
};

export function modelMetaFor(extensionId) {
  return EXTENSION_MODEL_META[extensionId] ?? null;
}

export function modelTypeOptions(extensionId) {
  return modelMetaFor(extensionId)?.modelTypes ?? [];
}

export function modelTypeValid(extensionId, value) {
  const options = modelTypeOptions(extensionId);
  return options.length === 0 || options.some((item) => item.value === value);
}

function stemOf(filename) {
  const base = String(filename ?? "").split(/[\\/]/).pop() ?? "";
  return base.replace(/\.[^.]+$/, "").toLowerCase();
}

function matchModelType(extensionId, filename) {
  const stem = stemOf(filename);
  const patterns = extensionId === "migraphx"
    ? [
      [/(^|[-_.])refiner([-_.]|$)/, "sdxl_refiner"],
      [/flux|schnell|kontext/, ""],
      [/sd[-_]?3(?:[._-]?5)?|stable[-_]?diffusion[-_]?3/, "sd3.x"],
      [/sd[-_]?2(?:[._-]?1)?|v[-_]?pred/, "sd2.x-768v"],
      [/sd[-_]?1(?:[._-]?5)?|v1[-_]?5|anything|realistic/, "sd1.x"],
      [/sdxl|xl|pony|illustrious|noobai/, "sdxl_base"],
    ]
    : [
      [/schnell/, "flux_schnell"],
      [/flux.*dev|flux1[-_]?dev/, "flux_dev"],
      [/refiner/, "sdxl_refiner"],
      [/auraflow/, "auraflow"],
      [/(^|[-_.])svd([-_.]|$)|stable[-_]?video/, "svd"],
      [/sd[-_]?3(?:\b|[._-])|stable[-_]?diffusion[-_]?3/, "sd3"],
      [/sd[-_]?2(?:[._-]?1)?/, "sd2.x-768v"],
      [/sd[-_]?1(?:[._-]?5)?|v1[-_]?5|anything|realistic/, "sd1.x"],
      [/sdxl|xl|pony|illustrious|noobai/, "sdxl_base"],
    ];
  for (const [pattern, value] of patterns) {
    if (pattern.test(stem)) {
      return value;
    }
  }
  return "sdxl_base";
}

export function suggestedModelType(extensionId, filename) {
  const value = matchModelType(extensionId, filename);
  if (value === "") {
    return "";
  }
  return modelTypeValid(extensionId, value) ? value : modelTypeOptions(extensionId)[0]?.value ?? "";
}

export function modelTypeLabel(extensionId, value) {
  const match = modelTypeOptions(extensionId).find((item) => item.value === value);
  return match?.label ?? value;
}
