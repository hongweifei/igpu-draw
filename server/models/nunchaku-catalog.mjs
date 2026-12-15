// Nunchaku 模型目录：官方 SVDQuant 4-bit 权重的常用文件。
//
// 只列出 ComfyUI-nunchaku 节点实际支持的模型家族；文件下载后进入
// ComfyUI 的 diffusion_models，由 Nunchaku 加载器读取。FP4 面向
// Blackwell（RTX 50 系），INT4 面向其他 NVIDIA 与 AMD ROCm。

import { createHash } from "node:crypto";
import path from "node:path";

const PRECISIONS = [
  { key: "fp4", label: "FP4", hardware: "RTX 50 系（Blackwell）" },
  { key: "int4", label: "INT4", hardware: "其他 NVIDIA 与 AMD ROCm" },
];

const MODELS = [
  {
    repo: "nunchaku-ai/nunchaku-flux.1-dev",
    family: "FLUX.1-dev",
    base: "FLUX.1-dev",
    description: "FLUX.1-dev 的 SVDQuant 量化模型；需要 FLUX 文本编码器与 VAE。",
    files: [
      ["svdq-fp4_r32-flux.1-dev.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-dev.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-flux.1-schnell",
    family: "FLUX.1-schnell",
    base: "FLUX.1-schnell",
    description: "FLUX.1-schnell 的 SVDQuant 量化模型；适合快速生成，需要 FLUX 文本编码器与 VAE。",
    files: [
      ["svdq-fp4_r32-flux.1-schnell.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-schnell.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-flux.1-kontext-dev",
    family: "FLUX.1-Kontext-dev",
    base: "FLUX.1-Kontext-dev",
    description: "FLUX.1-Kontext-dev 的 SVDQuant 量化模型；用于 Kontext 图生图与编辑工作流。",
    files: [
      ["svdq-fp4_r32-flux.1-kontext-dev.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-kontext-dev.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-flux.1-fill-dev",
    family: "FLUX.1-Fill-dev",
    base: "FLUX.1-Fill-dev",
    description: "FLUX.1-Fill-dev 的 SVDQuant 量化模型；用于局部重绘与补全工作流。",
    files: [
      ["svdq-fp4_r32-flux.1-fill-dev.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-fill-dev.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-flux.1-depth-dev",
    family: "FLUX.1-Depth-dev",
    base: "FLUX.1-Depth-dev",
    description: "FLUX.1-Depth-dev 的 SVDQuant 量化模型；用于深度图引导工作流。",
    files: [
      ["svdq-fp4_r32-flux.1-depth-dev.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-depth-dev.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-flux.1-canny-dev",
    family: "FLUX.1-Canny-dev",
    base: "FLUX.1-Canny-dev",
    description: "FLUX.1-Canny-dev 的 SVDQuant 量化模型；用于边缘图引导工作流。",
    files: [
      ["svdq-fp4_r32-flux.1-canny-dev.safetensors", "fp4", 32, ""],
      ["svdq-int4_r32-flux.1-canny-dev.safetensors", "int4", 32, ""],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-qwen-image",
    family: "Qwen-Image",
    base: "Qwen-Image",
    description: "Qwen-Image 的 SVDQuant 量化模型；需要 Qwen 文本编码器与 VAE。",
    files: [
      ["svdq-fp4_r32-qwen-image.safetensors", "fp4", 32, ""],
      ["svdq-fp4_r32-qwen-image-lightningv1.0-4steps.safetensors", "fp4", 32, "Lightning 4 步"],
      ["svdq-fp4_r32-qwen-image-lightningv1.1-8steps.safetensors", "fp4", 32, "Lightning 8 步"],
      ["svdq-fp4_r128-qwen-image.safetensors", "fp4", 128, ""],
      ["svdq-fp4_r128-qwen-image-lightningv1.0-4steps.safetensors", "fp4", 128, "Lightning 4 步"],
      ["svdq-fp4_r128-qwen-image-lightningv1.1-8steps.safetensors", "fp4", 128, "Lightning 8 步"],
      ["svdq-int4_r32-qwen-image.safetensors", "int4", 32, ""],
      ["svdq-int4_r32-qwen-image-lightningv1.0-4steps.safetensors", "int4", 32, "Lightning 4 步"],
      ["svdq-int4_r32-qwen-image-lightningv1.1-8steps.safetensors", "int4", 32, "Lightning 8 步"],
      ["svdq-int4_r128-qwen-image.safetensors", "int4", 128, ""],
      ["svdq-int4_r128-qwen-image-lightningv1.0-4steps.safetensors", "int4", 128, "Lightning 4 步"],
      ["svdq-int4_r128-qwen-image-lightningv1.1-8steps.safetensors", "int4", 128, "Lightning 8 步"],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-qwen-image-edit",
    family: "Qwen-Image-Edit",
    base: "Qwen-Image-Edit",
    description: "Qwen-Image-Edit 的 SVDQuant 量化模型；用于图像编辑工作流。",
    files: [
      ["svdq-fp4_r32-qwen-image-edit.safetensors", "fp4", 32, ""],
      ["svdq-fp4_r32-qwen-image-edit-lightningv1.0-4steps.safetensors", "fp4", 32, "Lightning 4 步"],
      ["svdq-fp4_r32-qwen-image-edit-lightningv1.0-8steps.safetensors", "fp4", 32, "Lightning 8 步"],
      ["svdq-fp4_r128-qwen-image-edit.safetensors", "fp4", 128, ""],
      ["svdq-fp4_r128-qwen-image-edit-lightningv1.0-4steps.safetensors", "fp4", 128, "Lightning 4 步"],
      ["svdq-fp4_r128-qwen-image-edit-lightningv1.0-8steps.safetensors", "fp4", 128, "Lightning 8 步"],
      ["svdq-int4_r32-qwen-image-edit.safetensors", "int4", 32, ""],
      ["svdq-int4_r32-qwen-image-edit-lightningv1.0-4steps.safetensors", "int4", 32, "Lightning 4 步"],
      ["svdq-int4_r32-qwen-image-edit-lightningv1.0-8steps.safetensors", "int4", 32, "Lightning 8 步"],
      ["svdq-int4_r128-qwen-image-edit.safetensors", "int4", 128, ""],
      ["svdq-int4_r128-qwen-image-edit-lightningv1.0-4steps.safetensors", "int4", 128, "Lightning 4 步"],
      ["svdq-int4_r128-qwen-image-edit-lightningv1.0-8steps.safetensors", "int4", 128, "Lightning 8 步"],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-qwen-image-edit-2509",
    family: "Qwen-Image-Edit 2509",
    base: "Qwen-Image-Edit 2509",
    description: "Qwen-Image-Edit 2509 的 SVDQuant 量化模型；用于 2509 版本的图像编辑工作流。",
    files: [
      ["svdq-fp4_r32-qwen-image-edit-2509.safetensors", "fp4", 32, ""],
      ["svdq-fp4_r32-qwen-image-edit-2509-lightningv2.0-4steps.safetensors", "fp4", 32, "Lightning 4 步"],
      ["svdq-fp4_r32-qwen-image-edit-2509-lightningv2.0-8steps.safetensors", "fp4", 32, "Lightning 8 步"],
      ["svdq-fp4_r128-qwen-image-edit-2509.safetensors", "fp4", 128, ""],
      ["svdq-fp4_r128-qwen-image-edit-2509-lightningv2.0-4steps.safetensors", "fp4", 128, "Lightning 4 步"],
      ["svdq-fp4_r128-qwen-image-edit-2509-lightningv2.0-8steps.safetensors", "fp4", 128, "Lightning 8 步"],
      ["svdq-int4_r32-qwen-image-edit-2509.safetensors", "int4", 32, ""],
      ["svdq-int4_r32-qwen-image-edit-2509-lightningv2.0-4steps.safetensors", "int4", 32, "Lightning 4 步"],
      ["svdq-int4_r32-qwen-image-edit-2509-lightningv2.0-8steps.safetensors", "int4", 32, "Lightning 8 步"],
      ["svdq-int4_r128-qwen-image-edit-2509.safetensors", "int4", 128, ""],
      ["svdq-int4_r128-qwen-image-edit-2509-lightningv2.0-4steps.safetensors", "int4", 128, "Lightning 4 步"],
      ["svdq-int4_r128-qwen-image-edit-2509-lightningv2.0-8steps.safetensors", "int4", 128, "Lightning 8 步"],
    ],
  },
  {
    repo: "nunchaku-ai/nunchaku-z-image-turbo",
    family: "Z-Image-Turbo",
    base: "Z-Image-Turbo",
    description: "Z-Image-Turbo 的 SVDQuant 量化模型；支持不同 rank 的质量与显存取舍。",
    files: [
      ["svdq-fp4_r32-z-image-turbo.safetensors", "fp4", 32, ""],
      ["svdq-fp4_r128-z-image-turbo.safetensors", "fp4", 128, ""],
      ["svdq-int4_r32-z-image-turbo.safetensors", "int4", 32, ""],
      ["svdq-int4_r128-z-image-turbo.safetensors", "int4", 128, ""],
      ["svdq-int4_r256-z-image-turbo.safetensors", "int4", 256, ""],
    ],
  },
];

function precisionOf(key) {
  return PRECISIONS.find((item) => item.key === key) ?? PRECISIONS[1];
}

export function nunchakuCatalog() {
  const entries = [];
  for (const model of MODELS) {
    for (const [file, precisionKey, rank, variant] of model.files) {
      const precision = precisionOf(precisionKey);
      const filename = path.posix.basename(file);
      const name = `Nunchaku ${model.family}${variant === "" ? "" : ` ${variant}`} · ${precision.label} (r${rank})`;
      const description = `${model.description} ${precision.hardware}。`;
      const url = `https://huggingface.co/${model.repo}/resolve/main/${file}`;
      const key = `${model.repo}\u0000${file}`;
      entries.push({
        id: createHash("sha256").update(key).digest("hex").slice(0, 16),
        name,
        type: "diffusion_model",
        typeLabel: "扩散模型",
        base: model.base,
        savePath: "diffusion_models",
        relative: `diffusion_models/${filename}`,
        filename,
        description,
        size: "",
        bytes: 0,
        url,
        reference: `https://huggingface.co/${model.repo}`,
        origin: "nunchaku",
        originLabel: "Nunchaku",
        templates: [],
        task: null,
      });
    }
  }
  return entries;
}
