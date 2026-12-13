// ComfyUI 组件式模型：只有所需文件全部就绪时才生成运行方式。
//
// ComfyUI 的模型清单由本地文件决定，不在目录里预置无法运行的固定条目。
// 这里只为已知的组件组合提供稳定标识与推荐参数；检查点仍由自动发现生成。

import { findModelInRoot, modelRoots } from "./roots.mjs";

const RECIPES = [
  {
    id: "anima-turbo-comfyui",
    label: "Anima Turbo（ComfyUI）",
    note: "ComfyUI 组件模型：Anima Turbo",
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
    siteBaseModels: ["Anima"],
    files: [
      "diffusion_models/anima-turbo-v1.2b.safetensors",
      "text_encoders/qwen_3_06b_base.safetensors",
      "vae/qwen_image_vae.safetensors",
    ],
    config: {
      unet: "anima-turbo-v1.2b.safetensors",
      clip: "qwen_3_06b_base.safetensors",
      vae: "qwen_image_vae.safetensors",
      textToImage: "anima-turbo-text-to-image.json",
    },
  },
  {
    id: "flux2-klein-4b-comfyui",
    label: "FLUX.2 Klein 4B（ComfyUI）",
    note: "ComfyUI 组件模型：FLUX.2 Klein 4B",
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
    siteBaseModels: ["Flux.2 Klein 4B-base", "Flux.2 Klein 4B"],
    files: [
      "diffusion_models/flux-2-klein-4b.safetensors",
      "text_encoders/qwen_3_4b.safetensors",
      "vae/flux2-vae.safetensors",
    ],
    config: {
      unet: "flux-2-klein-4b.safetensors",
      clip: "qwen_3_4b.safetensors",
      vae: "flux2-vae.safetensors",
      textToImage: "flux2-klein-text-to-image.json",
      referenceEdit: "flux2-klein-reference-edit.json",
    },
  },
];

export function comfyuiRecipePresets() {
  const root = modelRoots().find((item) => item.id === "comfyui");
  if (root === undefined) {
    return [];
  }
  return RECIPES.filter((recipe) =>
    recipe.files.every((file) => findModelInRoot(root, file) !== null))
    .map((recipe) => ({
      id: recipe.id,
      label: recipe.label,
      note: recipe.note,
      recipe: recipe.recipe,
      modelId: recipe.modelId,
      family: recipe.family,
      promptStyle: recipe.promptStyle,
      steps: recipe.steps,
      cfgScale: recipe.cfgScale,
      width: recipe.width,
      height: recipe.height,
      sizeMultiple: recipe.sizeMultiple,
      ...(recipe.stepsOptions === undefined ? {} : { stepsOptions: recipe.stepsOptions }),
      maxSize: recipe.maxSize,
      channel: "comfyui",
      siteBaseModels: recipe.siteBaseModels,
      config: { ...recipe.config },
    }));
}
