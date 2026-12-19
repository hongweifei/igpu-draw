// 工作流编辑器辅助：从 ComfyUI API 工作流与 meta 中识别模型文件、默认参数、
// 采样器/调度器、提示词与流程阶段，并提供友好表单读写与起步模板映射。

export const MODEL_TYPES = [
  { value: "checkpoint", label: "通用检查点（SDXL / SD1.5 / Pony / Illustrious 等）" },
  { value: "checkpoint-flux", label: "FLUX.1 检查点" },
  { value: "component", label: "分离组件（UNet + 文本编码器 + VAE）" },
  { value: "component-sd3", label: "SD3 / 16 通道组件" },
  { value: "component-flux2", label: "FLUX.2 组件" },
];

export const GENERATION_MODES = [
  { value: "generations", label: "文生图" },
  { value: "edits", label: "图生图" },
  { value: "inpaint", label: "局部重绘" },
];

export const MODEL_BINDINGS = [
  { key: "checkpoint", label: "检查点模型", category: "checkpoints", aliases: ["checkpoints"] },
  { key: "unet", label: "扩散模型", category: "diffusion_models", aliases: ["diffusion_models", "unet"] },
  { key: "clip", label: "文本编码器", category: "text_encoders", aliases: ["text_encoders", "clip"] },
  { key: "clip2", label: "第二文本编码器", category: "text_encoders", aliases: ["text_encoders", "clip"] },
  { key: "vae", label: "VAE", category: "vae", aliases: ["vae"] },
];

export const PARAM_FIELDS = [
  { key: "steps", label: "步数", kind: "number", step: "1" },
  { key: "cfgScale", label: "CFG", kind: "number", step: "0.1" },
  { key: "width", label: "宽", kind: "number", step: "8" },
  { key: "height", label: "高", kind: "number", step: "8" },
  { key: "seed", label: "默认种子", kind: "number", step: "1" },
  { key: "denoise", label: "重绘强度", kind: "number", step: "0.05" },
  { key: "batchSize", label: "批量数量", kind: "number", step: "1" },
  { key: "clipType", label: "CLIP 类型", kind: "text" },
];

export const CLIP_TYPE_SUGGESTIONS = [
  "stable_diffusion",
  "sd3",
  "flux",
  "flux2",
  "qwen_image",
  "lumina2",
];

export const SAMPLER_SUGGESTIONS = [
  "euler",
  "euler_cfg_pp",
  "euler_ancestral",
  "euler_ancestral_cfg_pp",
  "heun",
  "heunpp2",
  "exp_heun_2_x0",
  "exp_heun_2_x0_sde",
  "dpm_2",
  "dpm_2_ancestral",
  "lms",
  "dpm_fast",
  "dpm_adaptive",
  "dpmpp_2s_ancestral",
  "dpmpp_2s_ancestral_cfg_pp",
  "dpmpp_sde",
  "dpmpp_sde_gpu",
  "dpmpp_2m",
  "dpmpp_2m_cfg_pp",
  "dpmpp_2m_sde",
  "dpmpp_2m_sde_gpu",
  "dpmpp_2m_sde_heun",
  "dpmpp_2m_sde_heun_gpu",
  "dpmpp_3m_sde",
  "dpmpp_3m_sde_gpu",
  "ddpm",
  "lcm",
  "ipndm",
  "ipndm_v",
  "deis",
  "cfgpp_ud10_ab",
  "res_multistep",
  "res_multistep_cfg_pp",
  "res_multistep_ancestral",
  "res_multistep_ancestral_cfg_pp",
  "gradient_estimation",
  "gradient_estimation_cfg_pp",
  "er_sde",
  "seeds_2",
  "seeds_3",
  "sa_solver",
  "sa_solver_pece",
  "ddim",
  "uni_pc",
  "uni_pc_bh2",
];

export const SCHEDULER_SUGGESTIONS = [
  "simple",
  "sgm_uniform",
  "karras",
  "exponential",
  "ddim_uniform",
  "beta",
  "normal",
  "linear_quadratic",
  "kl_optimal",
];

const KNOWN_MODEL_PREFIXES = new Set([
  "checkpoints",
  "diffusion_models",
  "unet",
  "text_encoders",
  "clip",
  "vae",
]);

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function cloneValue(value) {
  if (value === undefined) {
    return undefined;
  }
  return typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function looksLikeNodeWorkflow(value) {
  return isPlainObject(value)
    && Object.values(value).some((node) => isPlainObject(node) && typeof node.class_type === "string");
}

export function formatDocument(meta, workflow) {
  return `${JSON.stringify({ meta, workflow }, null, 2)}\n`;
}

export function tagsToText(tags) {
  return Array.isArray(tags) ? tags.join("，") : "";
}

export function parseTags(text) {
  return String(text ?? "")
    .split(/[,，]+/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

export function parseJsonText(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") {
    throw new Error("请填写工作流 JSON；如果不想编辑 JSON，可使用上方表单设置模型与参数。");
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new Error(`工作流 JSON 解析失败：${error.message}`);
  }
  if (Array.isArray(parsed) || (isPlainObject(parsed) && Array.isArray(parsed.nodes) && (Array.isArray(parsed.links) || isPlainObject(parsed.links)))) {
    throw new Error("请粘贴 ComfyUI 导出的 API 格式工作流，而不是界面格式（含 nodes/links）");
  }
  if (
    isPlainObject(parsed)
    && isPlainObject(parsed.workflow)
    && !looksLikeNodeWorkflow(parsed)
    && (parsed.meta === undefined || parsed.meta === null || isPlainObject(parsed.meta))
  ) {
    return { workflow: parsed.workflow, meta: parsed.meta, wrapped: true };
  }
  if (!isPlainObject(parsed)) {
    throw new Error("工作流内容必须是 API 格式 JSON 对象");
  }
  if (!looksLikeNodeWorkflow(parsed)) {
    throw new Error("工作流内容必须是 ComfyUI API 格式节点对象（每个节点包含 class_type 与 inputs）");
  }
  return { workflow: parsed, meta: undefined, wrapped: false };
}

export function modesFromMeta(meta) {
  if (!isPlainObject(meta)) {
    return ["generations"];
  }
  if (meta.mask !== undefined && meta.mask !== null) {
    return ["inpaint"];
  }
  if (meta.image !== undefined && meta.image !== null) {
    return ["edits"];
  }
  return ["generations"];
}

export function scaffoldSpecFromId(scaffoldId) {
  switch (scaffoldId) {
    case "checkpoint-text-to-image":
      return { modelType: "checkpoint", generationMode: "generations" };
    case "checkpoint-image-to-image":
      return { modelType: "checkpoint", generationMode: "edits" };
    case "checkpoint-inpaint":
      return { modelType: "checkpoint", generationMode: "inpaint" };
    case "checkpoint-flux-text-to-image":
      return { modelType: "checkpoint-flux", generationMode: "generations" };
    case "component-latent-text-to-image":
      return { modelType: "component", generationMode: "generations" };
    case "component-image-to-image":
      return { modelType: "component", generationMode: "edits" };
    case "component-inpaint":
      return { modelType: "component", generationMode: "inpaint" };
    case "component-sd3-text-to-image":
      return { modelType: "component-sd3", generationMode: "generations" };
    case "component-flux2-text-to-image":
      return { modelType: "component-flux2", generationMode: "generations" };
    default:
      return null;
  }
}

export function scaffoldIdFor(modelType, generationMode) {
  if (modelType === "checkpoint-flux") {
    if (generationMode === "generations") {
      return "checkpoint-flux-text-to-image";
    }
    return generationMode === "inpaint" ? "checkpoint-inpaint" : "checkpoint-image-to-image";
  }
  if (modelType === "component" || modelType === "component-sd3" || modelType === "component-flux2") {
    if (generationMode === "generations") {
      if (modelType === "component-sd3") {
        return "component-sd3-text-to-image";
      }
      if (modelType === "component-flux2") {
        return "component-flux2-text-to-image";
      }
      return "component-latent-text-to-image";
    }
    return generationMode === "inpaint" ? "component-inpaint" : "component-image-to-image";
  }
  if (generationMode === "edits") {
    return "checkpoint-image-to-image";
  }
  if (generationMode === "inpaint") {
    return "checkpoint-inpaint";
  }
  return "checkpoint-text-to-image";
}

export function inferModelType(workflow, meta) {
  if (!isPlainObject(meta) || !isPlainObject(workflow)) {
    return null;
  }
  const clipType = readParamValue(workflow, meta, "clipType");
  const hasFlux2Latent = Object.values(workflow)
    .some((node) => isPlainObject(node) && node.class_type === "EmptyFlux2LatentImage");
  const hasSd3Latent = Object.values(workflow)
    .some((node) => isPlainObject(node) && node.class_type === "EmptySD3LatentImage");
  if (meta.checkpoint !== undefined && meta.checkpoint !== null) {
    if (hasSd3Latent && typeof clipType === "string" && clipType === "flux") {
      return "checkpoint-flux";
    }
    if (hasSd3Latent) {
      const checkpoint = resolveModelTarget(workflow, meta, "checkpoint");
      if (checkpoint !== null && /flux/i.test(String(checkpoint.value ?? ""))) {
        return "checkpoint-flux";
      }
    }
    return "checkpoint";
  }
  if (meta.unet !== undefined && meta.unet !== null) {
    if (clipType === "flux2" || hasFlux2Latent) {
      return "component-flux2";
    }
    if (clipType === "sd3" || (hasSd3Latent && clipType !== "stable_diffusion")) {
      return "component-sd3";
    }
    return "component";
  }
  return null;
}

export function normalizeModelOptionPath(itemPath, itemCategory = "") {
  const text = String(itemPath ?? "").trim();
  if (text === "") {
    return "";
  }
  const first = text.split("/")[0];
  if (first === "" || (!KNOWN_MODEL_PREFIXES.has(first) && first !== String(itemCategory ?? ""))) {
    return text;
  }
  const rest = text.slice(first.length + 1);
  return rest === "" ? text : rest;
}

function resolveNodeInput(workflow, nodeId, inputName) {
  if (typeof nodeId !== "string" || nodeId === "") {
    return null;
  }
  const node = isPlainObject(workflow) ? workflow[nodeId] : undefined;
  if (!isPlainObject(node) || !isPlainObject(node.inputs)) {
    return null;
  }
  return {
    nodeId,
    input: inputName,
    hasValue: Object.hasOwn(node.inputs, inputName),
    value: node.inputs[inputName],
  };
}

export function resolveModelTarget(workflow, meta, key) {
  const target = isPlainObject(meta) ? meta[key] : undefined;
  if (!Array.isArray(target) || target.length !== 2 || typeof target[0] !== "string" || typeof target[1] !== "string") {
    return null;
  }
  return resolveNodeInput(workflow, target[0], target[1]);
}

export function writeModelValue(workflow, meta, key, value) {
  const target = resolveModelTarget(workflow, meta, key);
  if (target === null) {
    return false;
  }
  workflow[target.nodeId].inputs[target.input] = value;
  return true;
}

export function listTargets(target) {
  if (!Array.isArray(target)) {
    return [];
  }
  if (Array.isArray(target[0])) {
    return target
      .filter((item) => Array.isArray(item) && item.length === 2 && typeof item[0] === "string" && typeof item[1] === "string");
  }
  if (typeof target[0] === "string" && typeof target[1] === "string") {
    return [target];
  }
  return [];
}

export function resolveParamTargets(workflow, meta, key) {
  const target = isPlainObject(meta) && isPlainObject(meta.inputs) ? meta.inputs[key] : undefined;
  return listTargets(target)
    .map(([nodeId, inputName]) => resolveNodeInput(workflow, nodeId, inputName))
    .filter((item) => item !== null);
}

export function readParamValue(workflow, meta, key) {
  const targets = resolveParamTargets(workflow, meta, key);
  const found = targets.find((item) => item.hasValue);
  return found === undefined ? undefined : found.value;
}

export function writeParamValue(workflow, meta, key, value) {
  const targets = resolveParamTargets(workflow, meta, key);
  let written = false;
  for (const target of targets) {
    workflow[target.nodeId].inputs[target.input] = value;
    written = true;
  }
  return written;
}

export function detectPromptNode(workflow, nodeId) {
  if (typeof nodeId !== "string" || nodeId === "") {
    return null;
  }
  const node = isPlainObject(workflow) ? workflow[nodeId] : undefined;
  if (!isPlainObject(node) || !isPlainObject(node.inputs) || !Object.hasOwn(node.inputs, "text")) {
    return null;
  }
  const value = node.inputs.text;
  if (value !== null && typeof value !== "string") {
    return null;
  }
  return { nodeId, text: value ?? "" };
}

function linkedSourceId(value) {
  return Array.isArray(value) && typeof value[0] === "string" && value[0] !== "" ? value[0] : null;
}

function detectLinkedSamplerTarget(workflow, value, targetInput) {
  const linkedId = linkedSourceId(value);
  if (linkedId === null) {
    return null;
  }
  const node = workflow[linkedId];
  if (!isPlainObject(node) || !isPlainObject(node.inputs)) {
    return null;
  }
  if (!Object.hasOwn(node.inputs, targetInput)) {
    return null;
  }
  const currentNode = node.inputs[targetInput];
  return {
    nodeId: linkedId,
    input: targetInput,
    value: typeof currentNode === "string" ? currentNode : String(currentNode ?? ""),
  };
}

export function detectSampler(workflow) {
  if (!isPlainObject(workflow)) {
    return { sampler: null, scheduler: null, nodeId: null };
  }
  let partial = null;
  for (const [id, node] of Object.entries(workflow)) {
    if (!isPlainObject(node) || !isPlainObject(node.inputs)) {
      continue;
    }
    if (node.class_type !== "KSampler" && node.class_type !== "KSamplerAdvanced") {
      continue;
    }
    const sampler = Object.hasOwn(node.inputs, "sampler_name")
      ? { nodeId: id, input: "sampler_name", value: typeof node.inputs.sampler_name === "string" ? node.inputs.sampler_name : String(node.inputs.sampler_name ?? "") }
      : null;
    const scheduler = Object.hasOwn(node.inputs, "scheduler")
      ? { nodeId: id, input: "scheduler", value: typeof node.inputs.scheduler === "string" ? node.inputs.scheduler : String(node.inputs.scheduler ?? "") }
      : null;
    if (sampler !== null && scheduler !== null) {
      return { sampler, scheduler, nodeId: id };
    }
    if (partial === null && (sampler !== null || scheduler !== null)) {
      partial = { sampler, scheduler, nodeId: id };
    }
  }
  if (partial !== null) {
    return partial;
  }
  for (const [id, node] of Object.entries(workflow)) {
    if (!isPlainObject(node) || !isPlainObject(node.inputs) || node.class_type !== "SamplerCustomAdvanced") {
      continue;
    }
    const sampler = detectLinkedSamplerTarget(workflow, node.inputs.sampler, "sampler_name");
    const scheduler = detectLinkedSamplerTarget(workflow, node.inputs.sigmas, "scheduler");
    if (sampler !== null || scheduler !== null) {
      return { sampler, scheduler, nodeId: id };
    }
  }
  return { sampler: null, scheduler: null, nodeId: null };
}

export function writeNodeInput(workflow, target, value) {
  if (target === null || !isPlainObject(workflow) || !isPlainObject(workflow[target.nodeId])) {
    return false;
  }
  const node = workflow[target.nodeId];
  if (!isPlainObject(node.inputs)) {
    return false;
  }
  node.inputs[target.input] = value;
  return true;
}

export function applyPreservedValues(sourceWorkflow, sourceMeta, targetWorkflow, targetMeta, options = {}) {
  const { preserveClipType = true } = options;
  if (!isPlainObject(sourceWorkflow) || !isPlainObject(sourceMeta) || !isPlainObject(targetWorkflow) || !isPlainObject(targetMeta)) {
    return;
  }
  for (const binding of MODEL_BINDINGS) {
    const from = resolveModelTarget(sourceWorkflow, sourceMeta, binding.key);
    const to = resolveModelTarget(targetWorkflow, targetMeta, binding.key);
    if (from !== null && to !== null && from.hasValue) {
      targetWorkflow[to.nodeId].inputs[to.input] = from.value;
    }
  }
  for (const field of PARAM_FIELDS) {
    if (field.key === "clipType" && !preserveClipType) {
      continue;
    }
    if (!isPlainObject(sourceMeta.inputs) || !Object.hasOwn(sourceMeta.inputs, field.key)) {
      continue;
    }
    if (!isPlainObject(targetMeta.inputs) || !Object.hasOwn(targetMeta.inputs, field.key)) {
      continue;
    }
    const value = readParamValue(sourceWorkflow, sourceMeta, field.key);
    if (value !== undefined) {
      writeParamValue(targetWorkflow, targetMeta, field.key, value);
    }
  }
  for (const role of ["positive", "negative"]) {
    const from = detectPromptNode(sourceWorkflow, sourceMeta[role]);
    const to = detectPromptNode(targetWorkflow, targetMeta[role]);
    if (from !== null && to !== null) {
      targetWorkflow[to.nodeId].inputs.text = from.text;
    }
  }
  const sourceSampler = detectSampler(sourceWorkflow);
  const targetSampler = detectSampler(targetWorkflow);
  for (const key of ["sampler", "scheduler"]) {
    const from = sourceSampler[key];
    const to = targetSampler[key];
    if (from !== null && to !== null && typeof from.value === "string" && from.value !== "") {
      targetWorkflow[to.nodeId].inputs[to.input] = from.value;
    }
  }
}

export function describeStages(workflow) {
  if (!isPlainObject(workflow)) {
    return [];
  }
  const nodes = Object.values(workflow).filter((node) => isPlainObject(node) && typeof node.class_type === "string");
  const stages = [
    { key: "models", label: "模型加载", count: nodes.filter((node) => node.class_type.includes("Loader")).length },
    { key: "inputs", label: "参考图/蒙版", count: nodes.filter((node) => node.class_type === "LoadImage" || node.class_type === "LoadImageMask").length },
    { key: "text", label: "文本编码", count: nodes.filter((node) => node.class_type === "CLIPTextEncode").length },
    { key: "sampling", label: "采样", count: nodes.filter((node) => ["KSampler", "KSamplerAdvanced", "SamplerCustomAdvanced"].includes(node.class_type)).length },
    { key: "decode", label: "解码", count: nodes.filter((node) => node.class_type === "VAEDecode" || node.class_type === "VAEDecodeTiled").length },
    { key: "save", label: "保存图片", count: nodes.filter((node) => node.class_type === "SaveImage").length },
  ];
  return stages.filter((stage) => stage.count > 0);
}

export function summarizeBindings(meta) {
  if (!isPlainObject(meta)) {
    return [];
  }
  const labels = [];
  const singleLabels = {
    checkpoint: "检查点模型",
    unet: "扩散模型",
    clip: "文本编码器",
    clip2: "第二文本编码器",
    vae: "VAE",
    positive: "正向提示词",
    negative: "负向提示词",
    prefix: "保存前缀",
    image: "参考图",
    mask: "蒙版",
  };
  for (const [key, label] of Object.entries(singleLabels)) {
    if (meta[key] !== undefined && meta[key] !== null) {
      labels.push(label);
    }
  }
  const inputs = isPlainObject(meta.inputs) ? meta.inputs : {};
  const known = PARAM_FIELDS.filter((field) => Object.hasOwn(inputs, field.key)).map((field) => field.label);
  if (Object.hasOwn(inputs, "sampler")) {
    known.push("采样器");
  }
  if (Object.hasOwn(inputs, "scheduler")) {
    known.push("调度器");
  }
  if (known.length > 0) {
    labels.push(`默认参数（${known.join("、")}）`);
  }
  const unknown = Object.keys(inputs).filter((key) =>
    key !== "sampler" && key !== "scheduler" && !PARAM_FIELDS.some((field) => field.key === key));
  if (unknown.length > 0) {
    labels.push(`自定义变量（${unknown.join("、")}）`);
  }
  return labels;
}
