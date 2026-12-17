// 工作流模板注册表：ComfyUI 工作流模板与各推理通道内置模型预设的统一来源。
//
// ComfyUI 模板按模型系列声明各模式的 API 工作流、配套模型文件与默认参数；
// 其余通道直接绑定真实存在的模型预设，不虚构引擎无法运行的工作流。
// 当前可用性根据引擎、模型文件与预设就绪状态计算，界面按此给出缺失项与操作。

import path from "node:path";
import { engineCompatible, engineSupported, findEngine, locateEngine } from "../engines/registry.mjs";
import { RYZENAI_PRESETS } from "../models/presets/ryzenai.mjs";
import {
  allPresets,
  catalogView,
  presetLoraLimit,
  presetReferenceLimit,
  presetSupportsMask,
} from "../models/catalog.mjs";
import { channelEngineId, channelLabel } from "../models/channels.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { presetRequirements } from "../models/requirements.mjs";
import { MODEL_EXTENSIONS, modelRoots } from "../models/roots.mjs";
import { walkModelFiles } from "../models/scan-sync.mjs";
import { sourceForPath } from "../models/sources.mjs";
import { MODEL_PROFILES } from "../models/model-profiles.mjs";
import { listWorkflows, workflowDetail } from "./index.mjs";

export const WORKFLOW_MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};

const CHANNEL_ORDER = ["comfyui", "npu", "ryzenai", "openvino", "thenoise", "sd-cpp", "online"];
const CATEGORY_ALIASES = {
  diffusion_models: ["diffusion_models", "unet"],
  text_encoders: ["text_encoders", "clip"],
  upscale_models: ["upscale_models", "upscalers"],
};

function channelRank(channel) {
  const index = CHANNEL_ORDER.indexOf(channel);
  return index === -1 ? CHANNEL_ORDER.length : index;
}

function profile(id) {
  return MODEL_PROFILES.find((item) => item.id === id) ?? null;
}

function profileCompanion(id, role) {
  const item = profile(id)?.companions?.find((companion) => companion.role === role) ?? null;
  return item === null
    ? null
    : {
      category: item.directory,
      candidates: [item.name],
      suggested: item.name,
      sourceId: item.sourceId ?? null,
    };
}

function clipRequirement(id, override = {}) {
  const base = profileCompanion(id, "CLIP");
  return base === null ? null : { role: "文本编码器", variable: "clip", ...base, ...override };
}

function clip2Requirement(id, override = {}) {
  const base = profileCompanion(id, "CLIP2");
  return base === null ? null : { role: "第二文本编码器", variable: "clip2", ...base, ...override };
}

function vaeRequirement(id, override = {}) {
  const base = profileCompanion(id, "VAE");
  return base === null ? null : { role: "VAE", variable: "vae", ...base, ...override };
}

function unetRequirement({ match, candidates = [], suggested = "model.safetensors", any = false } = {}) {
  return {
    role: "扩散模型",
    variable: "unet",
    category: "diffusion_models",
    candidates,
    match,
    suggested,
    any,
  };
}

function withProfileDefaults(defaults, extra = {}) {
  return {
    steps: 20,
    cfgScale: 4,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    minSize: 64,
    maxSize: 2048,
    promptStyle: "natural",
    ...defaults,
    ...extra,
  };
}

const COMFY_FAMILIES = [
  {
    id: "comfyui-checkpoint",
    title: "通用检查点模型",
    family: "通用检查点",
    description: "适用于 ComfyUI checkpoints 目录中的 SDXL、SD1.5、Pony、Illustrious、NoobAI、SD3 等整包检查点，覆盖文生图、图生图与局部重绘。",
    tags: ["ComfyUI", "检查点", "SDXL", "SD1.5", "Pony", "SD3"],
    configKind: "checkpoint",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "checkpoint-text-to-image.json",
      edits: "checkpoint-image-to-image.json",
      inpaint: "checkpoint-inpaint.json",
    },
    defaults: withProfileDefaults({ steps: 28, cfgScale: 7, sizeMultiple: 64, promptStyle: "tags" }),
    checkpoint: { any: true, suggested: "model.safetensors", role: "检查点" },
    presetMatch: /./,
    guide: "选择已安装的检查点并保存后即可生成；工作流会自动写入模型与参数。",
  },
  {
    id: "comfyui-anima-turbo",
    title: "Anima Turbo",
    family: "Anima",
    description: "Anima Turbo 的 ComfyUI 组件工作流，配套 qwen_3_06b_base 文本编码器与 qwen_image_vae，支持文生图、图生图与局部重绘；使用 8 步、CFG 1、euler / simple。",
    tags: ["ComfyUI", "Anima", "动漫", "Turbo"],
    profileId: "anima-turbo",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-anima-text-to-image.json",
      edits: "component-anima-image-to-image.json",
      inpaint: "component-anima-inpaint.json",
    },
    defaults: withProfileDefaults(profile("anima-turbo")?.defaults),
    clipType: "stable_diffusion",
    latentType: "EmptyLatentImage",
    presetMatch: /anima.*turbo|turbo.*anima/i,
    requirements: [
      unetRequirement({
        match: /^anima(?:-|_)turbo[^/]*\.safetensors$/i,
        candidates: ["anima-turbo-v1.2b.safetensors"],
        suggested: "anima-turbo-v1.2b.safetensors",
      }),
      clipRequirement("anima-turbo"),
      vaeRequirement("anima-turbo"),
    ],
    guide: "需要 Anima Turbo 扩散模型（例如 anima-turbo-v1.2b）、qwen_3_06b_base 文本编码器与 qwen_image_vae；缺少组件时可在 ComfyUI 模型库下载。",
  },
  {
    id: "comfyui-anima-base",
    title: "Anima Base",
    family: "Anima",
    description: "Anima Base 的 ComfyUI 组件工作流，配套 qwen_3_06b_base 文本编码器与 qwen_image_vae，支持文生图、图生图与局部重绘；使用 30 步、CFG 4、er_sde / simple。",
    tags: ["ComfyUI", "Anima", "动漫", "Base"],
    profileId: "anima-base",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-anima-base-text-to-image.json",
      edits: "component-anima-base-image-to-image.json",
      inpaint: "component-anima-base-inpaint.json",
    },
    defaults: withProfileDefaults(profile("anima-base")?.defaults),
    clipType: "stable_diffusion",
    latentType: "EmptyLatentImage",
    presetMatch: /anima/i,
    requirements: [
      unetRequirement({
        match: /^anima(?:-|_)(?!turbo)[^/]*\.safetensors$/i,
        candidates: ["anima-base-v1.0.safetensors"],
        suggested: "anima-base-v1.0.safetensors",
      }),
      clipRequirement("anima-base"),
      vaeRequirement("anima-base"),
    ],
    guide: "需要 Anima Base 扩散模型、qwen_3_06b_base 文本编码器与 qwen_image_vae；缺少组件时可在 ComfyUI 模型库下载。",
  },
  {
    id: "comfyui-flux1-checkpoint",
    title: "FLUX.1 检查点",
    family: "FLUX.1",
    description: "适用于整包 FLUX.1 检查点，文生图使用 16 通道空潜变量；schnell 建议 4 步，dev 建议 20 步，CFG 均为 1。",
    tags: ["ComfyUI", "FLUX.1", "检查点", "FLUX"],
    configKind: "checkpoint",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "checkpoint-flux-text-to-image.json",
      edits: "checkpoint-image-to-image.json",
      inpaint: "checkpoint-inpaint.json",
    },
    defaults: withProfileDefaults({ steps: 4, cfgScale: 1, sizeMultiple: 16 }),
    checkpoint: { match: /flux/i, suggested: "flux1-dev.safetensors", role: "检查点" },
    presetMatch: /flux/i,
    guide: "选择 FLUX.1 整包检查点；如果使用分离的扩散模型与文本编码器，请改用 FLUX.1 组件模板。",
  },
  {
    id: "comfyui-flux1",
    title: "FLUX.1 组件（dev / schnell）",
    family: "FLUX.1",
    description: "UNet + 双文本编码器（T5 / CLIP-L）+ VAE 的 FLUX.1 组件工作流，支持文生图、图生图与局部重绘；schnell 使用 4 步，dev 按 20 步。",
    tags: ["ComfyUI", "FLUX.1", "组件", "双文本编码器"],
    profileId: "flux1-dev",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-flux1-text-to-image.json",
      edits: "component-flux1-image-to-image.json",
      inpaint: "component-flux1-inpaint.json",
    },
    defaults: withProfileDefaults(profile("flux1-dev")?.defaults),
    clipType: "flux",
    latentType: "EmptySD3LatentImage",
    presetMatch: /flux\.?1|flux-?(dev|schnell)/i,
    requirements: [
      unetRequirement({
        match: /^(?!svdq-)(?!.*klein)(?=.*flux)(?=.*(?:dev|schnell)).*\.safetensors$/i,
        suggested: "flux1-dev.safetensors",
        candidates: ["flux1-dev.safetensors", "flux1-schnell.safetensors"],
      }),
      clipRequirement("flux1-dev", { match: /t5xxl/i }),
      clip2Requirement("flux1-dev", { match: /clip_l/i }),
      vaeRequirement("flux1-dev", { match: /^ae\.safetensors$/i }),
    ],
    guide: "需要 FLUX.1 扩散模型（flux1-dev / flux1-schnell）、t5xxl 文本编码器、clip_l 文本编码器与 ae VAE。缺少组件时可在 ComfyUI 模型库下载。",
  },
  {
    id: "comfyui-nunchaku-flux1",
    title: "Nunchaku FLUX.1",
    family: "FLUX.1",
    description: "使用 Nunchaku FLUX.1 专用加载器的量化模型工作流，配套 T5 / CLIP-L 与 ae VAE，支持文生图、图生图与局部重绘。",
    tags: ["ComfyUI", "FLUX.1", "Nunchaku", "SVDQuant"],
    profileId: "nunchaku-flux1",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-nunchaku-flux1-text-to-image.json",
      edits: "component-nunchaku-flux1-image-to-image.json",
      inpaint: "component-nunchaku-flux1-inpaint.json",
    },
    defaults: withProfileDefaults(profile("nunchaku-flux1")?.defaults),
    clipType: "flux",
    latentType: "EmptySD3LatentImage",
    presetMatch: /flux\.?1|flux-?(dev|schnell)/i,
    requirements: [
      unetRequirement({
        match: /^svdq-(?:fp4|int4)_r\d+-flux\.1-(?:dev|schnell).*\.safetensors$/i,
        suggested: "svdq-int4_r32-flux.1-dev.safetensors",
      }),
      clipRequirement("flux1-dev", { match: /t5xxl/i }),
      clip2Requirement("flux1-dev", { match: /clip_l/i }),
      vaeRequirement("flux1-dev", { match: /^ae\.safetensors$/i }),
    ],
    guide: "需要 ComfyUI-nunchaku 运行时与 Nunchaku FLUX.1 量化权重，以及 t5xxl、clip_l 与 ae VAE。可在 ComfyUI 模型库下载 Nunchaku 权重与组件。",
  },
  {
    id: "comfyui-flux2-klein",
    title: "FLUX.2 Klein 4B",
    family: "FLUX.2 Klein",
    description: "FLUX.2 Klein 4B 的官方 ComfyUI 文生图模板，以及组件图生图与局部重绘工作流；配套 qwen_3_4b 文本编码器与 flux2-vae。",
    tags: ["ComfyUI", "FLUX.2", "Klein", "官方模板"],
    profileId: "flux2-klein",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "template-flux2-klein-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults(profile("flux2-klein")?.defaults),
    clipType: "flux2",
    latentType: "EmptyFlux2LatentImage",
    presetMatch: /klein|flux\.?2/i,
    requirements: [
      unetRequirement({
        match: /flux-?2-klein.*\.safetensors$/i,
        candidates: ["flux-2-klein-4b.safetensors", "flux-2-klein-base-4b.safetensors"],
        suggested: "flux-2-klein-4b.safetensors",
      }),
      clipRequirement("flux2-klein", { match: /qwen_3_4b/i }),
      vaeRequirement("flux2-klein", { match: /flux2-vae/i }),
    ],
    guide: "需要 FLUX.2 Klein 扩散模型、qwen_3_4b 文本编码器与 flux2-vae；缺少组件时可在表单中直接加入下载任务。",
  },
  {
    id: "comfyui-z-image-turbo",
    title: "Z-Image Turbo",
    family: "Z-Image",
    description: "Z-Image / Z-Image Turbo 的 ComfyUI 模板工作流，以及组件图生图与局部重绘；配套 qwen_3_4b 文本编码器与 ae VAE。",
    tags: ["ComfyUI", "Z-Image", "Turbo", "官方模板"],
    profileId: "z-image-turbo",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "template-z-image-turbo-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults(profile("z-image-turbo")?.defaults),
    clipType: "lumina2",
    latentType: "EmptySD3LatentImage",
    presetMatch: /z[ -]?image/i,
    requirements: [
      unetRequirement({
        match: /^(?!svdq-).*z[_-]?image.*turbo.*\.safetensors$/i,
        candidates: ["z_image_turbo_bf16.safetensors", "z-image-turbo.safetensors"],
        suggested: "z_image_turbo_bf16.safetensors",
      }),
      clipRequirement("z-image-turbo", { match: /qwen_3_4b/i }),
      vaeRequirement("z-image-turbo", { match: /^ae\.safetensors$/i }),
    ],
    guide: "需要 Z-Image Turbo 扩散模型、qwen_3_4b 文本编码器与 ae VAE；缺少组件时可在表单中直接加入下载任务。",
  },
  {
    id: "comfyui-nunchaku-z-image",
    title: "Nunchaku Z-Image Turbo",
    family: "Z-Image",
    description: "Nunchaku Z-Image Turbo 的专用加载器工作流，支持文生图、图生图与局部重绘，默认 9 步、CFG 1。",
    tags: ["ComfyUI", "Z-Image", "Turbo", "Nunchaku", "SVDQuant"],
    profileId: "nunchaku-z-image-turbo",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-nunchaku-z-image-text-to-image.json",
      edits: "component-nunchaku-z-image-image-to-image.json",
      inpaint: "component-nunchaku-z-image-inpaint.json",
    },
    defaults: withProfileDefaults(profile("nunchaku-z-image-turbo")?.defaults),
    clipType: "lumina2",
    latentType: "EmptySD3LatentImage",
    presetMatch: /z[ -]?image/i,
    requirements: [
      unetRequirement({
        match: /^svdq-(?:fp4|int4)_r\d+-z-image-turbo\.safetensors$/i,
        suggested: "svdq-fp4_r128-z-image-turbo.safetensors",
      }),
      clipRequirement("z-image-turbo", { match: /qwen_3_4b/i }),
      vaeRequirement("z-image-turbo", { match: /^ae\.safetensors$/i }),
    ],
    guide: "需要 ComfyUI-nunchaku 运行时与 Nunchaku Z-Image Turbo 量化权重，以及 qwen_3_4b 与 ae VAE；缺少组件时可在表单中直接加入下载任务。",
  },
  {
    id: "comfyui-qwen-image",
    title: "Qwen-Image",
    family: "Qwen-Image",
    description: "Qwen-Image 的组件工作流，配套 Qwen 文本编码器与 VAE，支持文生图、图生图与局部重绘。",
    tags: ["ComfyUI", "Qwen-Image", "组件"],
    profileId: "qwen-image",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-qwen-image-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults(profile("qwen-image")?.defaults),
    clipType: "qwen_image",
    latentType: "EmptySD3LatentImage",
    presetMatch: /qwen/i,
    requirements: [
      unetRequirement({
        match: /^(?!svdq-)(?=.*qwen[_-]?image)(?!.*edit).*\.safetensors$/i,
        candidates: ["qwen_image_bf16.safetensors", "qwen_image_fp8_e4m3fn.safetensors"],
        suggested: "qwen_image_bf16.safetensors",
      }),
      clipRequirement("qwen-image", { match: /qwen.*vl|qwen_2\.5/i }),
      vaeRequirement("qwen-image", { match: /qwen.*vae/i }),
    ],
    guide: "需要 Qwen-Image 扩散模型、qwen_2.5_vl 文本编码器与 qwen_image_vae。缺少组件时可在 ComfyUI 模型库下载，或改用 Nunchaku Qwen-Image 量化模板。",
  },
  {
    id: "comfyui-nunchaku-qwen-image",
    title: "Nunchaku Qwen-Image",
    family: "Qwen-Image",
    description: "Nunchaku Qwen-Image 专用加载器工作流，支持 Lightning 量化权重的文生图、图生图与局部重绘。",
    tags: ["ComfyUI", "Qwen-Image", "Nunchaku", "SVDQuant"],
    profileId: "nunchaku-qwen-image",
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-nunchaku-qwen-image-text-to-image.json",
      edits: "component-nunchaku-qwen-image-image-to-image.json",
      inpaint: "component-nunchaku-qwen-image-inpaint.json",
    },
    defaults: withProfileDefaults(profile("nunchaku-qwen-image")?.defaults),
    clipType: "qwen_image",
    latentType: "EmptySD3LatentImage",
    presetMatch: /qwen/i,
    requirements: [
      unetRequirement({
        match: /^svdq-(?:fp4|int4)_r\d+-qwen-image(?:-lightning[^/]*)?\.safetensors$/i,
        suggested: "svdq-fp4_r32-qwen-image-lightningv1.0-4steps.safetensors",
      }),
      clipRequirement("qwen-image", { match: /qwen.*vl|qwen_2\.5/i }),
      vaeRequirement("qwen-image", { match: /qwen.*vae/i }),
    ],
    guide: "需要 ComfyUI-nunchaku 运行时与 Nunchaku Qwen-Image 量化权重，以及 Qwen 文本编码器与 qwen_image_vae。",
  },
  {
    id: "comfyui-nunchaku-qwen-edit",
    title: "Nunchaku Qwen-Image-Edit / 2509",
    family: "Qwen-Image-Edit",
    description: "Qwen-Image-Edit 与 2509 的 Nunchaku 量化编辑模型模板，使用图生图工作流进行参考图编辑；默认 4 步 Lightning 参数。",
    tags: ["ComfyUI", "Qwen-Image-Edit", "Nunchaku", "参考图编辑"],
    profileId: "nunchaku-qwen-image-edit",
    configKind: "components",
    modes: ["edits"],
    workflows: {
      generations: "component-nunchaku-qwen-image-text-to-image.json",
      edits: "component-nunchaku-qwen-image-image-to-image.json",
      inpaint: "component-nunchaku-qwen-image-inpaint.json",
    },
    defaults: withProfileDefaults(profile("nunchaku-qwen-image-edit")?.defaults),
    clipType: "qwen_image",
    latentType: "EmptySD3LatentImage",
    presetMatch: /qwen.*edit/i,
    requirements: [
      unetRequirement({
        match: /^svdq-(?:fp4|int4)_r\d+-qwen-image-edit(?:-2509)?(?:-lightning[^/]*)?\.safetensors$/i,
        suggested: "svdq-fp4_r32-qwen-image-edit-lightningv1.0-4steps.safetensors",
      }),
      clipRequirement("qwen-image", { match: /qwen.*vl|qwen_2\.5/i }),
      vaeRequirement("qwen-image", { match: /qwen.*vae/i }),
    ],
    guide: "需要 ComfyUI-nunchaku 运行时、Qwen-Image-Edit（或 2509）量化权重、Qwen 文本编码器与 VAE。保存后在创作页切换到图生图并添加参考图。",
  },
  {
    id: "comfyui-moss-image",
    title: "MOSS Image",
    family: "MOSS Image",
    description: "MOSS Image 的 ComfyUI 官方文生图模板，包含提示词扩写节点；配套 qwen3.5 文本编码器与 flux2-vae_small。",
    tags: ["ComfyUI", "MOSS", "官方模板"],
    profileId: "moss-image",
    configKind: "components",
    modes: ["generations"],
    workflows: {
      generations: "template-moss-image-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults(profile("moss-image")?.defaults),
    clipType: "moss_image",
    latentType: "EmptyFlux2LatentImage",
    presetMatch: /moss/i,
    requirements: [
      unetRequirement({
        match: /^moss[_-]?image.*\.safetensors$/i,
        candidates: ["moss_image_base_int8_convrot.safetensors"],
        suggested: "moss_image_base_int8_convrot.safetensors",
      }),
      clipRequirement("moss-image", { match: /qwen3\.?5/i }),
      vaeRequirement("moss-image", { match: /flux2-vae_small/i }),
    ],
    guide: "需要 MOSS Image 扩散模型、qwen3.5 文本编码器与 flux2-vae_small；缺少组件时可在 ComfyUI 模型库下载。",
  },
  {
    id: "comfyui-sd3",
    title: "SD3 / SD3.5 组件",
    family: "SD3",
    description: "SD3 / SD3.5 的组件工作流（SD3 空潜变量与 sd3 CLIP 类型），支持文生图、图生图与局部重绘。",
    tags: ["ComfyUI", "SD3", "SD3.5", "组件"],
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-sd3-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults({
      steps: 28,
      cfgScale: 4.5,
      width: 1024,
      height: 1024,
      sizeMultiple: 16,
      promptStyle: "natural",
    }),
    clipType: "sd3",
    latentType: "EmptySD3LatentImage",
    presetMatch: /sd[ .-]?3|stable[ -]?diffusion[ -]?3/i,
    requirements: [
      unetRequirement({
        match: /sd[_-]?3|stable[_-]?diffusion[_-]?3/i,
        suggested: "sd3.5_medium.safetensors",
      }),
      {
        role: "文本编码器",
        variable: "clip",
        category: "text_encoders",
        any: true,
        candidates: ["clip_l.safetensors"],
        suggested: "clip_l.safetensors",
      },
      {
        role: "VAE",
        variable: "vae",
        category: "vae",
        any: true,
        candidates: ["ae.safetensors"],
        suggested: "ae.safetensors",
      },
    ],
    guide: "需要 SD3 / SD3.5 扩散模型、CLIP 文本编码器与 VAE。请选择与模型匹配的组件文件；缺少组件时可在 ComfyUI 模型库下载。",
  },
  {
    id: "comfyui-component",
    title: "自定义组件（UNet / CLIP / VAE）",
    family: "通用组件",
    description: "任意单 CLIP 组件模型组合：选择扩散模型、文本编码器与 VAE，配合通用文生图、图生图与局部重绘工作流运行。",
    tags: ["ComfyUI", "组件", "自定义"],
    configKind: "components",
    modes: ["generations", "edits", "inpaint"],
    workflows: {
      generations: "component-latent-text-to-image.json",
      edits: "component-image-to-image.json",
      inpaint: "component-inpaint.json",
    },
    defaults: withProfileDefaults({ steps: 20, cfgScale: 7, width: 1024, height: 1024, sizeMultiple: 16 }),
    clipType: "stable_diffusion",
    latentType: "EmptyLatentImage",
    presetMatch: /.*/,
    requirements: [
      { role: "扩散模型", variable: "unet", category: "diffusion_models", any: true, suggested: "model.safetensors" },
      { role: "文本编码器", variable: "clip", category: "text_encoders", any: true, suggested: "clip.safetensors" },
      { role: "VAE", variable: "vae", category: "vae", any: true, suggested: "vae.safetensors" },
    ],
    guide: "选择已安装的 UNet、CLIP 与 VAE 文件；FLUX.1、FLUX.2、Z-Image、Qwen-Image、MOSS 等模型请优先使用对应系列模板。",
  },
];

const CONFIG_TEMPLATES = [
  {
    id: "config-sd-cpp",
    title: "stable-diffusion.cpp 自定义模型",
    family: "stable-diffusion.cpp",
    channel: "sd-cpp",
    kind: "config",
    modes: ["generations", "edits", "inpaint"],
    description: "通过自定义模型配置 stable-diffusion.cpp 的 recipe 与模型槽位（Vulkan 本地权重推理）。",
    tags: ["配置模板", "stable-diffusion.cpp", "Vulkan"],
    defaults: { steps: 20, cfgScale: 7, width: 1024, height: 1024, sizeMultiple: 8, minSize: 64, maxSize: 2048, promptStyle: "natural" },
    draft: {
      label: "",
      channel: "sd-cpp",
      family: "",
      note: "由工作流模板创建，请在自定义模型中填写 recipe 与模型槽位。",
      promptStyle: "natural",
      steps: 20,
      cfgScale: 7,
      width: 1024,
      height: 1024,
      sizeMultiple: 8,
      minSize: 64,
      maxSize: 2048,
      config: { recipe: "", models: {}, nativeReferences: false },
    },
    guide: "stable-diffusion.cpp 模型需要 recipe（例如 sdxl-checkpoint、flux2-klein-4b）与模型槽位 JSON；保存前可从模型文件中选择本地权重。",
  },
  {
    id: "config-thenoise",
    title: "TheNoise 自定义模型",
    family: "TheNoise",
    channel: "thenoise",
    kind: "config",
    modes: ["generations"],
    description: "为本地扩散模型、文本编码器与 VAE 创建 TheNoise 运行方式（在表单中勾选支持参考图编辑后可启用图生图）；也可以在模型管理中同步官方配方后直接使用配方模板。",
    tags: ["配置模板", "TheNoise", "ROCm", "CUDA"],
    defaults: { steps: 20, cfgScale: 7, width: 1024, height: 1024, sizeMultiple: 8, minSize: 64, maxSize: 2048, promptStyle: "natural" },
    draft: {
      label: "",
      channel: "thenoise",
      family: "",
      note: "由工作流模板创建，请确认扩散模型、VAE 与文本编码器路径。",
      promptStyle: "natural",
      steps: 20,
      cfgScale: 7,
      width: 1024,
      height: 1024,
      sizeMultiple: 8,
      minSize: 64,
      maxSize: 2048,
      config: { dit: "", vae: "", textEncoder: "", edit: false },
    },
    guide: "TheNoise 自定义模型需要工作台模型目录中的扩散模型、VAE 与文本编码器；缺少官方配方时可先在模型管理中同步 TheNoise 配方。",
  },
];

function engineInfo(engineId) {
  if (engineId === null) {
    return { supported: true, ready: true };
  }
  const engine = findEngine(engineId);
  if (engine === null) {
    return { supported: false, ready: false };
  }
  const supported = engineSupported(engine);
  const ready = supported && locateEngine(engine) !== null && engineCompatible(engine);
  return { supported, ready };
}

function engineActions(engineId) {
  const info = engineInfo(engineId);
  const actions = [];
  if (!info.supported) {
    return actions;
  }
  if (!info.ready) {
    actions.push({ id: "open-engine", label: "打开引擎管理" });
  }
  return actions;
}

function availabilityReady(extra = {}) {
  return {
    status: "ready",
    label: "就绪",
    message: "",
    missing: [],
    engineReady: true,
    platformSupported: true,
    actions: [],
    ...extra,
  };
}

function buildViewTemplate({
  id,
  title,
  family,
  channel,
  kind,
  mode,
  modes,
  modeLabels = null,
  description,
  tags,
  workflow = null,
  workflows = null,
  presetId = null,
  defaults = {},
  capabilities = null,
  requirements = [],
  availability,
  order = 0,
}) {
  return {
    id,
    title,
    family,
    channel,
    channelLabel: channelLabel(channel),
    engine: channelEngineId(channel),
    kind,
    builtin: true,
    source: "builtin",
    mode,
    modes: [...modes],
    modeLabels: modeLabels ?? { ...WORKFLOW_MODE_LABELS },
    description,
    tags: [...new Set(tags.filter(Boolean))],
    workflow,
    workflows,
    presetId,
    defaults,
    capabilities,
    requirements,
    availability,
    order,
  };
}

function listCategoryFiles(root, category, cache) {
  if (cache.has(category)) {
    return cache.get(category);
  }
  const categories = CATEGORY_ALIASES[category] ?? [category];
  const found = new Map();
  const collect = (directory) => {
    walkModelFiles(directory, { maxDepth: 4, extensions: MODEL_EXTENSIONS }, ({ relative }) => {
      const key = relative.toLowerCase();
      if (!found.has(key)) {
        found.set(key, { relative, name: path.posix.basename(relative) });
      }
    });
  };
  for (const name of categories) {
    collect(path.join(root.directory, name));
    for (const extra of root.extraPaths ?? []) {
      if (extra.category === name) {
        collect(extra.directory);
      }
    }
  }
  const sorted = [...found.values()].sort((left, right) => left.relative.localeCompare(right.relative));
  cache.set(category, sorted);
  return sorted;
}

function resolveComfyRequirement(requirement, root, filesCache) {
  const files = listCategoryFiles(root, requirement.category, filesCache);
  let installed = null;
  if (Array.isArray(requirement.candidates) && requirement.candidates.length > 0) {
    const wanted = new Set(requirement.candidates.map((item) => item.toLowerCase()));
    installed = files.find((file) => wanted.has(file.relative.toLowerCase())) ?? null;
  }
  if (installed === null && requirement.match instanceof RegExp) {
    installed = files.find((file) => requirement.match.test(file.relative)) ?? null;
  }
  if (installed === null && requirement.any === true) {
    installed = files[0] ?? null;
  }
  const relative = installed !== null
    ? `${requirement.category}/${installed.relative}`
    : requirement.suggested
      ? `${requirement.category}/${requirement.suggested}`
      : null;
  const name = installed !== null
    ? installed.name
    : requirement.suggested
      ? path.posix.basename(requirement.suggested)
      : requirement.role;
  const sourceId = requirement.sourceId ?? (relative === null ? null : sourceForPath(relative)?.id ?? null);
    return {
      role: requirement.role,
      variable: requirement.variable ?? null,
      category: requirement.category,
      relative,
      name,
      loader: installed !== null ? installed.relative : "",
      installed: installed !== null,
      sourceId,
      optionalAny: requirement.any === true,
    };
}

function suggestedComfyRequirements(definition) {
  if (definition.configKind === "checkpoint") {
    const rule = definition.checkpoint ?? { any: true };
    const suggested = rule.suggested ?? "model.safetensors";
    return [{
      role: rule.role ?? "检查点",
      variable: "checkpoint",
      category: "checkpoints",
      relative: `checkpoints/${suggested}`,
      name: path.posix.basename(suggested),
      loader: "",
      installed: false,
      sourceId: null,
      optionalAny: true,
    }];
  }
  return (definition.requirements ?? []).map((requirement) => {
    const relative = requirement.suggested
      ? `${requirement.category}/${requirement.suggested}`
      : null;
    return {
      role: requirement.role,
      variable: requirement.variable ?? null,
      category: requirement.category,
      relative,
      name: requirement.suggested
        ? path.posix.basename(requirement.suggested)
        : requirement.role,
      loader: "",
      installed: false,
      sourceId: requirement.sourceId ?? (relative === null ? null : sourceForPath(relative)?.id ?? null),
      optionalAny: requirement.any === true,
    };
  });
}

function describeMissingRequirement(item) {
  if (item.optionalAny === true) {
    return `${item.role}（${item.category} 目录，或直接在表单中选择已安装文件）`;
  }
  return `${item.role}（${item.relative ?? item.name}）`;
}

function comfyRequirements(definition, root, filesCache) {
  if (definition.configKind === "checkpoint") {
    const rule = definition.checkpoint ?? { any: true };
    const resolved = resolveComfyRequirement({
      role: rule.role ?? "检查点",
      variable: "checkpoint",
      category: "checkpoints",
      any: rule.any === true,
      match: rule.match,
      suggested: rule.suggested,
    }, root, filesCache);
    return [resolved];
  }
  return (definition.requirements ?? []).map((requirement) =>
    resolveComfyRequirement(requirement, root, filesCache));
}

function comfyAvailability(definition, root, requirements) {
  if (root === undefined) {
    return {
      status: "needs-engine",
      label: "需要 ComfyUI",
      message: "尚未检测到 ComfyUI 安装或 ComfyUI 模型目录；先在引擎管理中配置 ComfyUI。",
      missing: [],
      engineReady: false,
      platformSupported: true,
      actions: [{ id: "open-engine", label: "打开引擎管理" }],
    };
  }
  const missing = requirements.filter((item) => !item.installed);
  if (missing.length > 0) {
    return {
      status: "needs-files",
      label: "缺少模型文件",
      message: `缺少 ${missing.length} 个模型文件：${missing.map(describeMissingRequirement).join("、")}。`,
      missing: missing.map((item) => ({ role: item.role, path: item.relative, name: item.name })),
      engineReady: true,
      platformSupported: true,
      actions: [{ id: "open-comfy-library", label: "打开 ComfyUI 模型库" }],
    };
  }
  return availabilityReady({ message: definition.guide ?? definition.description });
}

function modeLabelsForFamily(definition) {
  return { ...WORKFLOW_MODE_LABELS };
}

function buildComfyRecords(context) {
  const root = context.roots.find((item) => item.id === "comfyui");
  const filesCache = new Map();
  return COMFY_FAMILIES.map((definition, index) => {
    const requirements = root === undefined
      ? suggestedComfyRequirements(definition)
      : comfyRequirements(definition, root, filesCache);
    const availability = comfyAvailability(definition, root, requirements);
    const primaryMode = definition.modes.includes("generations") ? "generations" : definition.modes[0];
    const supportsReference = definition.modes.includes("edits");
    const supportsInpaint = definition.modes.includes("inpaint");
    const view = buildViewTemplate({
      id: definition.id,
      title: definition.title,
      family: definition.family,
      channel: "comfyui",
      kind: "workflow",
      mode: primaryMode,
      modes: definition.modes,
      modeLabels: modeLabelsForFamily(definition),
      description: definition.description,
      tags: ["ComfyUI", definition.family, ...definition.tags],
      workflow: definition.workflows[primaryMode] ?? null,
      workflows: { ...definition.workflows },
      defaults: { ...definition.defaults },
      capabilities: {
        referenceLimit: supportsReference || supportsInpaint ? 1 : 0,
        supportsReference,
        supportsMask: supportsInpaint,
        supportsInpaint,
        requiresReference: false,
        upscale: false,
        loraLimit: 8,
        promptRequired: true,
      },
      requirements,
      availability,
      order: channelRank("comfyui") * 10000 + index,
    });
    return { view, definition, requirements, root };
  });
}

function presetModes(preset) {
  const mask = presetSupportsMask(preset);
  const referenceLimit = presetReferenceLimit(preset);
  const modes = [];
  if (preset.requiresReference !== true) {
    modes.push("generations");
  }
  if (referenceLimit > 0 || preset.requiresReference === true) {
    modes.push("edits");
  }
  if (mask) {
    modes.push("inpaint");
  }
  if (modes.length === 0) {
    modes.push("generations");
  }
  return modes;
}

function presetTitle(preset) {
  if (preset.channel === "online") {
    return preset.label;
  }
  const stripped = preset.label.replace(/（[^）]*）\s*$/, "").trim();
  return stripped === "" ? preset.label : stripped;
}

function presetModeLabels(preset) {
  if (preset.upscale === true) {
    return { ...WORKFLOW_MODE_LABELS, edits: "放大" };
  }
  return { ...WORKFLOW_MODE_LABELS };
}

function presetDefaults(preset) {
  return {
    steps: preset.steps,
    cfgScale: preset.cfgScale,
    width: preset.width,
    height: preset.height,
    sizeMultiple: preset.sizeMultiple,
    minSize: preset.minSize ?? 64,
    maxSize: preset.maxSize ?? Math.max(preset.width, preset.height),
    promptStyle: preset.promptStyle ?? "natural",
    ...(preset.fixedSize === true ? { fixedSize: true } : {}),
    ...(Array.isArray(preset.sizes) ? { sizes: [...preset.sizes] } : {}),
    ...(Array.isArray(preset.stepsOptions) ? { stepsOptions: [...preset.stepsOptions] } : {}),
    ...(preset.fixedBatch === true ? { fixedBatch: true } : {}),
    ...(preset.channel === "online" ? { strength: 0.65 } : {}),
  };
}

function requirementMissing(requirements) {
  return requirements
    .filter((item) => !item.present)
    .map((item) => ({ role: item.role, path: item.path, name: path.posix.basename(item.path ?? item.role) }));
}

function presetAvailability(preset, viewPreset, requirements) {
  if (preset.channel === "online") {
    return availabilityReady();
  }
  const engineId = channelEngineId(preset.channel);
  const engine = engineInfo(engineId);
  const platformSupported = viewPreset?.platformSupported ?? engine.supported;
  const engineReady = viewPreset?.engineReady ?? engine.ready;
  if (platformSupported !== true) {
    return {
      status: "unsupported",
      label: "当前平台不可用",
      message: "当前平台或硬件不提供这个通道的运行环境。",
      missing: [],
      engineReady: false,
      platformSupported: false,
      actions: [],
    };
  }
  if (viewPreset?.usable === true) {
    return availabilityReady();
  }
  const missing = requirementMissing(requirements);
  const actions = [];
  const pushModelManager = () => actions.push({
    id: "open-model-manager",
    label: "打开模型管理",
    channel: preset.channel,
  });
  if (preset.channel === "openvino") {
    if (missing.length > 0) {
      pushModelManager();
      if (!engineReady) {
        actions.push({ id: "open-engine", label: "打开引擎管理" });
      }
      const mode = preset.config?.mode === "convert" ? "convert" : "download";
      return {
        status: "not-installed",
        label: mode === "convert" ? "未转换" : "未安装",
        message: `${preset.label} 的 OpenVINO IR 模型尚未${mode === "convert" ? "转换" : "安装"}，可在模型管理中下载或转换。`,
        missing: missing.length > 0 ? missing : [{ role: "OpenVINO 模型目录", path: preset.config?.model ?? "", name: preset.config?.model ?? "" }],
        engineReady: engineReady !== false,
        platformSupported: true,
        actions,
      };
    }
    if (engineReady !== true) {
      return {
        status: "needs-engine",
        label: "需要 OpenVINO",
        message: "尚未检测到可用的 OpenVINO GenAI 运行时，请先在引擎管理中安装。",
        missing: [],
        engineReady: false,
        platformSupported: true,
        actions: [{ id: "open-engine", label: "打开引擎管理" }],
      };
    }
    return availabilityReady();
  }
  if (preset.channel === "npu") {
    if (engineReady !== true) {
      return {
        status: "needs-engine",
        label: "需要 VigenFlow",
        message: "尚未检测到可用的 VigenFlow 运行时，请先在引擎管理中安装。",
        missing: [],
        engineReady: false,
        platformSupported: true,
        actions: [{ id: "open-engine", label: "打开引擎管理" }],
      };
    }
    if (viewPreset?.weightsReady === false) {
      const model = preset.config?.model ?? preset.modelId ?? "";
      return {
        status: "needs-weights",
        label: "权重未准备",
        message: "VigenFlow 权重尚未准备，请在引擎管理中准备权重后再使用该模板。",
        missing: model === "" ? [] : [{ role: "VigenFlow 权重", path: model, name: model }],
        engineReady: true,
        platformSupported: true,
        actions: [{ id: "open-engine", label: "准备权重" }],
      };
    }
    return availabilityReady();
  }
  if (preset.channel === "ryzenai") {
    if (engineReady !== true) {
      return {
        status: "needs-engine",
        label: "需要 Ryzen AI",
        message: "尚未检测到可用的 Ryzen AI GenAI-SD 运行时；安装 Ryzen AI 后即可使用官方 NPU 权重。",
        missing: [],
        engineReady: false,
        platformSupported: true,
        actions: [{ id: "open-engine", label: "打开引擎管理" }],
      };
    }
    if (viewPreset?.weightsReady === false) {
      pushModelManager();
      return {
        status: "needs-weights",
        label: "权重未下载",
        message: "Ryzen AI 官方权重尚未下载，可在模型管理中下载后使用。",
        missing: [],
        engineReady: true,
        platformSupported: true,
        actions,
      };
    }
    return availabilityReady();
  }
  if (missing.length > 0) {
    pushModelManager();
    if (engineReady !== true) {
      actions.push({ id: "open-engine", label: "打开引擎管理" });
    }
    return {
      status: "needs-files",
      label: "缺少模型文件",
      message: `缺少 ${missing.length} 个模型文件：${missing.map((item) => `${item.role}（${item.path ?? item.name}）`).join("、")}。`,
      missing,
      engineReady: engineReady !== false,
      platformSupported: true,
      actions,
    };
  }
  if (engineReady !== true) {
    return {
      status: "needs-engine",
      label: "需要引擎",
      message: "尚未检测到可用推理引擎，请先在引擎管理中安装或指定已有运行时。",
      missing: [],
      engineReady: false,
      platformSupported: true,
      actions: engineActions(engineId),
    };
  }
  return availabilityReady();
}

function presetTemplateId(preset) {
  const slug = preset.id.replace(/[^A-Za-z0-9_-]+/g, "-");
  if (preset.channel === "online" || slug.startsWith(`${preset.channel}-`)) {
    return `preset-${slug}`;
  }
  return `preset-${preset.channel}-${slug}`;
}

function buildPresetRecord(preset, viewPreset, roots, index) {
  const modes = presetModes(preset);
  const primaryMode = preset.requiresReference === true
    ? "edits"
    : modes.includes("generations")
      ? "generations"
      : modes[0];
  const referenceLimit = presetReferenceLimit(preset);
  const mask = presetSupportsMask(preset);
  const requirements = presetRequirements(preset, roots);
  const availability = presetAvailability(preset, viewPreset, requirements);
  const family = preset.channel === "online"
    ? preset.family ?? preset.online?.providerName ?? "在线模型"
    : preset.modelLabel ?? preset.family ?? presetTitle(preset);
  const title = presetTitle(preset);
  const modeLabels = presetModeLabels(preset);
  const view = buildViewTemplate({
    id: presetTemplateId(preset),
    title,
    family,
    channel: preset.channel,
    kind: "preset",
    mode: primaryMode,
    modes,
    modeLabels,
    description: preset.note || `${channelLabel(preset.channel)} 模型模板`,
    tags: [
      channelLabel(preset.channel),
      family,
      preset.recipe,
      ...modes.map((mode) => modeLabels[mode] ?? WORKFLOW_MODE_LABELS[mode]),
    ],
    presetId: preset.id,
    defaults: presetDefaults(preset),
    capabilities: {
      referenceLimit,
      supportsReference: referenceLimit > 0,
      supportsMask: mask,
      supportsInpaint: mask,
      requiresReference: preset.requiresReference === true,
      upscale: preset.upscale === true,
      loraLimit: presetLoraLimit(preset),
      promptRequired: preset.promptRequired !== false,
    },
    requirements,
    availability,
    order: channelRank(preset.channel) * 10000 + index,
  });
  return { view, preset, viewPreset };
}

function buildConfigRecord(definition, index) {
  const engineId = channelEngineId(definition.channel);
  const engine = engineInfo(engineId);
  const availability = engine.supported === false
    ? {
      status: "unsupported",
      label: "当前平台不可用",
      message: "当前平台不提供该引擎的运行时。",
      missing: [],
      engineReady: false,
      platformSupported: false,
      actions: [],
    }
    : engine.ready === true
      ? availabilityReady({ message: definition.description })
      : {
        status: "needs-engine",
        label: "需要引擎",
        message: `尚未检测到可用的 ${channelLabel(definition.channel)} 运行时，请先在引擎管理中安装或指定已有运行时。`,
        missing: [],
        engineReady: false,
        platformSupported: true,
        actions: [{ id: "open-engine", label: "打开引擎管理" }],
      };
  const view = buildViewTemplate({
    id: definition.id,
    title: definition.title,
    family: definition.family,
    channel: definition.channel,
    kind: "config",
    mode: "generations",
    modes: definition.modes,
    description: definition.description,
    tags: definition.tags,
    defaults: definition.defaults,
    capabilities: {
      referenceLimit: 4,
      supportsReference: true,
      supportsMask: definition.channel === "sd-cpp",
      supportsInpaint: definition.channel === "sd-cpp",
      requiresReference: false,
      upscale: false,
      loraLimit: 8,
      promptRequired: true,
    },
    requirements: [],
    availability,
    order: channelRank(definition.channel) * 10000 + 500 + index,
  });
  return { view, definition };
}

function userWorkflowModes(detail) {
  const meta = detail.meta ?? {};
  const inferred = [];
  if (meta.mask !== undefined) {
    inferred.push("inpaint");
  } else if (meta.image !== undefined) {
    inferred.push("edits");
  } else {
    inferred.push("generations");
  }
  const declared = Array.isArray(detail.metadata?.modes) ? detail.metadata.modes : [];
  const supported = inferred.filter((mode) => declared.includes(mode));
  return supported.length > 0 ? supported : inferred;
}

function buildUserWorkflowRecord(detail, index) {
  const info = detail.metadata ?? {};
  const modes = userWorkflowModes(detail);
  const primaryMode = modes[0];
  const workflows = Object.fromEntries(modes.map((mode) => [mode, detail.name]));
  const supportsReference = modes.includes("edits");
  const supportsInpaint = modes.includes("inpaint");
  const view = buildViewTemplate({
    id: `user-workflow:${detail.name}`,
    title: info.title || detail.name,
    family: info.family || "我的工作流",
    channel: info.channel || "comfyui",
    kind: "workflow",
    mode: primaryMode,
    modes,
    description: info.description || "我的自定义 ComfyUI API 工作流。",
    tags: ["我的工作流", info.family, ...(Array.isArray(info.tags) ? info.tags : [])].filter(Boolean),
    workflow: detail.name,
    workflows,
    defaults: {},
    capabilities: {
      referenceLimit: supportsReference || supportsInpaint ? 1 : 0,
      supportsReference,
      supportsMask: supportsInpaint,
      supportsInpaint,
      requiresReference: false,
      upscale: false,
      loraLimit: 8,
      promptRequired: true,
    },
    requirements: [],
    availability: availabilityReady({
      label: "我的工作流",
      message: info.description || "自定义工作流，可在模型编辑中选择模型文件后保存。",
      actions: [],
    }),
    order: 9000 + index,
  });
  view.builtin = false;
  view.source = "user";
  return { view, userWorkflow: detail };
}

function buildUserWorkflowApply(detail, template, mode) {
  const info = detail.metadata ?? {};
  const meta = detail.meta ?? {};
  const name = detail.name;
  const label = info.title || name;
  const draft = {
    label,
    channel: "comfyui",
    family: info.family || label,
    note: `由我的工作流创建：${label}`,
    promptStyle: "natural",
    steps: 20,
    cfgScale: 4,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    minSize: 64,
    maxSize: 2048,
    config: {},
    guide: {
      title: "我的工作流说明",
      detail: [
        info.description || "",
        "请确认模型文件与各模式使用的工作流后保存；保存后即可在生成页选择该模型。",
      ].filter(Boolean).join(" "),
    },
  };
  const hasCheckpoint = meta.checkpoint !== undefined;
  const hasComponents = meta.unet !== undefined && meta.clip !== undefined && meta.vae !== undefined;
  if (hasCheckpoint) {
    draft.config = {
      checkpoint: "",
      textToImage: mode === "generations" ? name : "checkpoint-text-to-image.json",
      referenceEdit: mode === "edits" ? name : "checkpoint-image-to-image.json",
      inpaint: mode === "inpaint" ? name : "checkpoint-inpaint.json",
    };
  } else if (hasComponents) {
    draft.config = {
      unet: "",
      clip: "",
      vae: "",
      textToImage: mode === "generations" ? name : "component-latent-text-to-image.json",
      referenceEdit: mode === "edits" ? name : "component-image-to-image.json",
      inpaint: mode === "inpaint" ? name : "component-inpaint.json",
    };
  } else {
    draft.config = {
      workflowOnly: true,
      textToImage: name,
    };
    if (mode === "edits") {
      draft.config.referenceEdit = name;
    }
    if (mode === "inpaint") {
      draft.config.inpaint = name;
    }
  }
  return {
    template,
    action: "custom-draft",
    available: true,
    presetId: null,
    mode,
    defaults: template.defaults,
    capabilities: template.capabilities,
    availability: template.availability,
    draft,
    message: template.availability.message,
  };
}

function buildAllRecords(view) {
  const roots = modelRoots();
  const rootMap = new Map(roots.map((root) => [root.id, root]));
  const viewPresets = new Map(view.presets.map((preset) => [preset.id, preset]));
  const rawPresets = allPresets();
  const rawById = new Map(rawPresets.map((preset) => [preset.id, preset]));

  const records = [];
  const comfyContext = { roots, rootMap };
  records.push(...buildComfyRecords(comfyContext));
  let userWorkflowIndex = 0;
  for (const item of listWorkflows()) {
    if (item.source !== "user" || item.valid !== true) {
      continue;
    }
    try {
      const detail = workflowDetail(item.name);
      const record = buildUserWorkflowRecord(detail, userWorkflowIndex);
      records.push(record);
      userWorkflowIndex += 1;
    } catch {
      // 损坏的用户工作流只在“我的工作流”中提示，不进入模板画廊。
    }
  }

  let index = 0;
  const seenPresetIds = new Set();
  for (const preset of rawPresets) {
    if (preset.nodeLocal === false || preset.custom === true) {
      continue;
    }
    if (!["npu", "openvino", "ryzenai", "thenoise", "online"].includes(preset.channel)) {
      continue;
    }
    if (seenPresetIds.has(preset.id)) {
      continue;
    }
    seenPresetIds.add(preset.id);
    records.push(buildPresetRecord(preset, viewPresets.get(preset.id) ?? null, rootMap, index));
    index += 1;
  }
  for (const definition of RYZENAI_PRESETS) {
    const preset = rawById.get(definition.id);
    if (preset !== undefined) {
      continue;
    }
    const synthetic = { ...definition, nodeId: "local", nodeLocal: true, local: true };
    records.push(buildPresetRecord(synthetic, null, rootMap, index));
    index += 1;
  }
  for (const [configIndex, definition] of CONFIG_TEMPLATES.entries()) {
    records.push(buildConfigRecord(definition, configIndex));
  }
  records.sort((left, right) => left.view.order - right.view.order || left.view.title.localeCompare(right.view.title, "zh-Hans-CN"));
  return records;
}

async function buildRecords() {
  const view = await withReadiness(catalogView(null));
  return buildAllRecords(view);
}

export async function listModelTemplates() {
  const records = await buildRecords();
  return records.map((record) => record.view);
}

export async function modelTemplateDetail(id) {
  const records = await buildRecords();
  const record = records.find((item) => item.view.id === id);
  if (record === undefined) {
    throw new Error(`工作流模板不存在：${id}`);
  }
  return record.view;
}

function companionView(requirement) {
  if (requirement === null || requirement === undefined) {
    return null;
  }
  return {
    relative: requirement.relative,
    loader: requirement.loader,
    name: requirement.name,
    directory: requirement.category,
    installed: requirement.installed === true,
    installedPath: requirement.installed === true ? requirement.relative : "",
    sourceId: requirement.sourceId ?? null,
  };
}

function buildCompanionGroup(record) {
  const byVariable = new Map(record.requirements.map((item) => [item.variable, item]));
  const definition = record.definition;
  const missing = record.requirements.filter((item) => !item.installed);
  const guideDetail = [
    definition.guide ?? definition.description ?? "",
    missing.length > 0
      ? `缺少：${missing.map(describeMissingRequirement).join("、")}。可以在下方加入下载任务，或在表单中改选已安装的文件。`
      : "所需组件文件已齐全。",
  ].filter((value) => value !== "").join(" ");
  return {
    title: definition.title,
    tutorialUrl: null,
    models: record.requirements.map(companionView).filter((item) => item !== null),
    unet: companionView(byVariable.get("unet") ?? null),
    clip: companionView(byVariable.get("clip") ?? null),
    clip2: companionView(byVariable.get("clip2") ?? null),
    vae: companionView(byVariable.get("vae") ?? null),
    loras: [],
    defaults: { ...definition.defaults },
    textWorkflow: definition.workflows.generations ?? null,
    referenceWorkflow: definition.workflows.edits ?? null,
    inpaintWorkflow: definition.workflows.inpaint ?? null,
    guide: {
      title: `${definition.title} 说明`,
      detail: guideDetail,
    },
    ready: record.requirements.every((item) => item.installed),
  };
}

function buildComfyDraft(record) {
  const definition = record.definition;
  const byVariable = new Map(record.requirements.map((item) => [item.variable, item]));
  const defaults = definition.defaults;
  const draft = {
    label: definition.title,
    channel: "comfyui",
    family: definition.family,
    note: `由工作流模板创建：${definition.title}`,
    promptStyle: defaults.promptStyle ?? "natural",
    steps: defaults.steps ?? 20,
    cfgScale: defaults.cfgScale ?? 4,
    width: defaults.width ?? 1024,
    height: defaults.height ?? 1024,
    sizeMultiple: defaults.sizeMultiple ?? 16,
    minSize: defaults.minSize ?? 64,
    maxSize: defaults.maxSize ?? 2048,
    config: {},
    guide: {
      title: `${definition.title} 模板`,
      detail: [
        definition.guide ?? definition.description,
        (() => {
          const missing = record.requirements.filter((item) => !item.installed);
          return missing.length === 0
            ? "所需模型文件已齐全，确认后即可加入模型列表。"
            : `缺少：${missing.map(describeMissingRequirement).join("、")}。可在下方加入下载任务，或在表单中改选已安装的文件。`;
        })(),
      ].filter(Boolean).join(" "),
    },
  };
  if (definition.configKind === "checkpoint") {
    const checkpoint = byVariable.get("checkpoint");
    draft.config = {
      checkpoint: checkpoint?.loader ?? "",
      textToImage: definition.workflows.generations,
      referenceEdit: definition.workflows.edits,
      inpaint: definition.workflows.inpaint,
    };
    return draft;
  }
  const unet = byVariable.get("unet");
  const clip = byVariable.get("clip");
  const clip2 = byVariable.get("clip2");
  const vae = byVariable.get("vae");
  draft.config = {
    unet: unet?.loader ?? "",
    clip: clip?.loader ?? "",
    vae: vae?.loader ?? "",
    textToImage: definition.workflows.generations,
    referenceEdit: definition.workflows.edits,
    inpaint: definition.workflows.inpaint,
  };
  if (clip2 !== undefined) {
    draft.config.clip2 = clip2.loader ?? "";
  }
  if (typeof definition.clipType === "string" && definition.clipType !== "") {
    draft.config.clipType = definition.clipType;
  }
  draft.companions = { groups: [buildCompanionGroup(record)] };
  return draft;
}

function matchComfyPreset(record, mode, rawPresets, viewPresets) {
  const definition = record.definition;
  if (record.root === undefined) {
    return null;
  }
  const candidates = rawPresets
    .filter((preset) => preset.nodeId === "local" && preset.channel === "comfyui")
    .filter((preset) => viewPresets.get(preset.id)?.usable === true)
    .filter((preset) => {
      const config = preset.config ?? {};
      if (definition.configKind === "checkpoint") {
        if (typeof config.checkpoint !== "string" || config.checkpoint === "") {
          return false;
        }
        if (definition.checkpoint?.match instanceof RegExp && !definition.checkpoint.match.test(config.checkpoint)) {
          return false;
        }
        return modeSupportedByConfig(config, definition, mode);
      }
      if (config.workflowOnly === true) {
        return false;
      }
      if (typeof config.unet !== "string" || typeof config.clip !== "string" || typeof config.vae !== "string") {
        return false;
      }
      if (definition.presetMatch instanceof RegExp) {
        const label = `${preset.label ?? ""} ${preset.family ?? ""}`;
        if (!definition.presetMatch.test(label)) {
          return false;
        }
      }
      return modeSupportedByConfig(config, definition, mode);
    });
  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((left, right) => Number(right.custom === true) - Number(left.custom === true));
  return candidates[0];
}

function modeSupportedByConfig(config, definition, mode) {
  if (mode === "generations") {
    return config.textToImage === definition.workflows.generations;
  }
  if (mode === "edits") {
    return config.referenceEdit === definition.workflows.edits;
  }
  if (mode === "inpaint") {
    return config.inpaint === definition.workflows.inpaint;
  }
  return false;
}

export async function applyWorkflowTemplate(id, requestedMode = null) {
  const records = await buildRecords();
  const record = records.find((item) => item.view.id === id);
  if (record === undefined) {
    throw new Error(`工作流模板不存在：${id}`);
  }
  const template = record.view;
  const mode = requestedMode ?? template.mode;
  if (!template.modes.includes(mode)) {
    throw new Error(`模板「${template.title}」不支持该生成模式`);
  }
  if (record.userWorkflow !== undefined) {
    return buildUserWorkflowApply(record.userWorkflow, template, mode);
  }
  if (template.kind === "preset") {
    return {
      template,
      action: "preset",
      available: template.availability.status === "ready",
      presetId: template.presetId,
      mode,
      defaults: template.defaults,
      capabilities: template.capabilities,
      availability: template.availability,
      message: template.availability.message,
    };
  }
  if (template.kind === "config") {
    return {
      template,
      action: "custom-draft",
      available: template.availability.status !== "unsupported",
      presetId: null,
      mode,
      defaults: template.defaults,
      capabilities: template.capabilities,
      availability: template.availability,
      draft: { ...record.definition.draft, config: structuredClone(record.definition.draft.config) },
      message: template.availability.message,
    };
  }
  const rawPresets = allPresets();
  const view = await withReadiness(catalogView(null));
  const viewPresets = new Map(view.presets.map((preset) => [preset.id, preset]));
  const existing = matchComfyPreset(record, mode, rawPresets, viewPresets);
  if (existing !== null) {
    return {
      template,
      action: "preset",
      available: true,
      presetId: existing.id,
      mode,
      defaults: template.defaults,
      capabilities: template.capabilities,
      availability: availabilityReady({ message: `已找到可用的现有模型：${existing.label}` }),
      message: `已找到可用的现有模型：${existing.label}`,
    };
  }
  return {
    template,
    action: "custom-draft",
    available: template.availability.status === "ready",
    presetId: null,
    mode,
    defaults: template.defaults,
    capabilities: template.capabilities,
    availability: template.availability,
    draft: buildComfyDraft(record),
    message: template.availability.message,
  };
}
