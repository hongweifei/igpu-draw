// ComfyUI 工作流库：内置工作流与用户创建/编辑的 API 工作流。
//
// 用户工作流文档结构：
//   { metadata: { title, description, channel, family, modes, tags, createdAt, updatedAt },
//     meta: { ...绑定... }, workflow: { ...ComfyUI API 格式节点... } }
// 旧文档只有 { meta, workflow }，读取时按文件名与绑定推导默认元数据，不改写原文件。
// 界面工作流格式（nodes/links）不在此处解析；内置工作流保持只读。

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { transaction } from "../core/database.mjs";
import { deleteDocument, documentExists, listDocuments, readDocument, writeDocument } from "../core/documents.mjs";
import { WORKFLOW_DIR } from "../core/paths.mjs";
import { machineScope } from "../core/scopes.mjs";
import { MODEL_LOADER_FIELDS } from "../models/model-profiles.mjs";
import { findSamplingTargets } from "./sampling.mjs";
import { renameWorkflowModelReferences, workflowModelUsage } from "./usage.mjs";

const DOCUMENT_KIND = "workflow";
const MACHINE = machineScope();

export const WORKFLOW_MODES = [
  { value: "generations", label: "文生图" },
  { value: "edits", label: "图生图" },
  { value: "inpaint", label: "局部重绘" },
];

export const WORKFLOW_CHANNELS = [
  { value: "comfyui", label: "ComfyUI" },
  { value: "sd-cpp", label: "stable-diffusion.cpp" },
  { value: "thenoise", label: "TheNoise" },
  { value: "npu", label: "VigenFlow（NPU）" },
  { value: "ryzenai", label: "Ryzen AI" },
  { value: "openvino", label: "OpenVINO" },
  { value: "generic", label: "通用" },
];

const MODE_VALUES = new Set(WORKFLOW_MODES.map((item) => item.value));
const CHANNEL_VALUES = new Set(WORKFLOW_CHANNELS.map((item) => item.value));
const VARIABLE_KEYS = new Set([
  "cfgScale",
  "seed",
  "steps",
  "denoise",
  "width",
  "height",
  "batchSize",
  "clipType",
  "sampler",
  "scheduler",
]);

const SCAFFOLD_DEFINITIONS = [
  {
    id: "checkpoint-text-to-image",
    workflowName: "checkpoint-text-to-image.json",
    title: "通用检查点 · 文生图",
    family: "通用检查点",
    modes: ["generations"],
    description: "任意 ComfyUI 检查点（checkpoints 目录）的文生图工作流：只绑定检查点、正向/负向提示词与常用采样参数。",
    tags: ["ComfyUI", "检查点", "通用", "文生图"],
  },
  {
    id: "checkpoint-image-to-image",
    workflowName: "checkpoint-image-to-image.json",
    title: "通用检查点 · 图生图",
    family: "通用检查点",
    modes: ["edits"],
    description: "任意检查点的参考图编辑工作流，带参考图与重绘强度变量。",
    tags: ["ComfyUI", "检查点", "通用", "图生图"],
  },
  {
    id: "checkpoint-inpaint",
    workflowName: "checkpoint-inpaint.json",
    title: "通用检查点 · 局部重绘",
    family: "通用检查点",
    modes: ["inpaint"],
    description: "任意检查点的蒙版局部重绘工作流。",
    tags: ["ComfyUI", "检查点", "通用", "局部重绘"],
  },
  {
    id: "component-latent-text-to-image",
    workflowName: "component-latent-text-to-image.json",
    title: "通用组件 · 文生图",
    family: "通用组件",
    modes: ["generations"],
    description: "任意 UNet + CLIP + VAE 组合模型的文生图工作流，绑定三个加载器与常用采样参数。",
    tags: ["ComfyUI", "组件", "通用", "文生图"],
  },
  {
    id: "component-image-to-image",
    workflowName: "component-image-to-image.json",
    title: "通用组件 · 图生图",
    family: "通用组件",
    modes: ["edits"],
    description: "任意 UNet + CLIP + VAE 组合模型的参考图编辑工作流。",
    tags: ["ComfyUI", "组件", "通用", "图生图"],
  },
  {
    id: "component-inpaint",
    workflowName: "component-inpaint.json",
    title: "通用组件 · 局部重绘",
    family: "通用组件",
    modes: ["inpaint"],
    description: "任意 UNet + CLIP + VAE 组合模型的蒙版局部重绘工作流。",
    tags: ["ComfyUI", "组件", "通用", "局部重绘"],
  },
  {
    id: "checkpoint-flux-text-to-image",
    workflowName: "checkpoint-flux-text-to-image.json",
    title: "FLUX.1 检查点 · 文生图",
    channel: "comfyui",
    family: "FLUX.1 检查点",
    modes: ["generations"],
    description: "FLUX.1 检查点模型的文生图工作流，绑定检查点、正负向提示词与常用采样参数。",
    tags: ["ComfyUI", "FLUX.1", "检查点", "文生图"],
  },
  {
    id: "component-sd3-text-to-image",
    workflowName: "component-sd3-text-to-image.json",
    title: "SD3 / 16 通道组件 · 文生图",
    channel: "comfyui",
    family: "SD3 组件",
    modes: ["generations"],
    description: "SD3 / SD3.5 等 16 通道模型的 UNet + CLIP + VAE 组件文生图工作流，CLIP 类型默认为 sd3。",
    tags: ["ComfyUI", "SD3", "组件", "文生图"],
  },
  {
    id: "component-flux2-text-to-image",
    workflowName: "component-flux2-text-to-image.json",
    title: "FLUX.2 组件 · 文生图",
    channel: "comfyui",
    family: "FLUX.2 组件",
    modes: ["generations"],
    description: "FLUX.2 组件模型的 UNet + CLIP + VAE 文生图工作流，CLIP 类型默认为 flux2。",
    tags: ["ComfyUI", "FLUX.2", "组件", "文生图"],
  },
];

export function workflowChannelLabel(value) {
  return WORKFLOW_CHANNELS.find((item) => item.value === value)?.label ?? value;
}

export function workflowModeLabel(value) {
  return WORKFLOW_MODES.find((item) => item.value === value)?.label ?? value;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function workflowName(value, label = "工作流") {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "" || text !== path.basename(text) || !text.endsWith(".json") || text === ".json" || text.includes("\0")) {
    throw new Error(`${label}必须是 JSON 文件名`);
  }
  return text;
}

function assertNewWorkflowName(value, label = "工作流文件名") {
  const text = workflowName(value, label);
  const stem = text.slice(0, -".json".length);
  if (text.length > 140) {
    throw new Error(`${label}不能超过 140 个字符`);
  }
  if (stem.startsWith(".") || /[\\/:*?"<>|]/.test(stem) || /[\u0000-\u001f]/.test(stem)) {
    throw new Error(`${label}包含不支持的字符`);
  }
  return text;
}

function filenameFromTitle(title, fallback = "workflow") {
  const cleaned = String(title ?? "")
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  const stem = [...cleaned].slice(0, 80).join("") || `${fallback}-${Date.now().toString(36)}`;
  return `${stem}.json`;
}

function builtinExists(name) {
  return existsSync(path.join(WORKFLOW_DIR, name));
}

function userDocumentExists(name) {
  return documentExists(DOCUMENT_KIND, name, MACHINE);
}

function nextAvailableName(base) {
  const stem = base.slice(0, -".json".length);
  let candidate = base;
  let index = 2;
  while (builtinExists(candidate) || userDocumentExists(candidate)) {
    candidate = `${stem}-${index}.json`;
    index += 1;
  }
  return candidate;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function workflowExists(name) {
  const file = workflowName(name);
  return builtinExists(file) || userDocumentExists(file);
}

function inferModes(meta) {
  if (!isPlainObject(meta)) {
    return ["generations"];
  }
  if (meta.mask !== undefined) {
    return ["inpaint"];
  }
  if (meta.image !== undefined) {
    return ["edits"];
  }
  return ["generations"];
}

function titleFromFilename(name) {
  return name.slice(0, -".json".length);
}

function extractMetadataInput(body) {
  const input = isPlainObject(body?.metadata) ? { ...body.metadata } : {};
  for (const key of ["title", "description", "channel", "family", "modes", "tags"]) {
    if (body?.[key] !== undefined) {
      input[key] = body[key];
    }
  }
  return input;
}

function normalizeModesValue(value, fallback) {
  if (value === undefined) {
    return fallback;
  }
  let raw;
  if (typeof value === "string") {
    raw = value.split(/[,，\s]+/).map((item) => item.trim()).filter((item) => item !== "");
  } else if (Array.isArray(value)) {
    raw = value;
  } else {
    throw new Error("生成模式必须是数组或逗号分隔的文本");
  }
  const result = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new Error("生成模式必须是文本");
    }
    const mode = item.trim();
    if (!MODE_VALUES.has(mode)) {
      throw new Error(`未知的生成模式：${mode}`);
    }
    if (!result.includes(mode)) {
      result.push(mode);
    }
  }
  if (result.length === 0) {
    if (value !== undefined) {
      throw new Error("请至少选择一种支持的生成模式");
    }
    return fallback;
  }
  return WORKFLOW_MODES.map((item) => item.value).filter((mode) => result.includes(mode));
}

function normalizeTagsValue(value, fallback) {
  if (value === undefined) {
    return fallback;
  }
  let raw;
  if (typeof value === "string") {
    raw = value.split(/[,，]+/).map((item) => item.trim()).filter((item) => item !== "");
  } else if (Array.isArray(value)) {
    raw = value;
  } else {
    throw new Error("工作流标签必须是数组或逗号分隔的文本");
  }
  const result = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new Error("工作流标签必须是文本");
    }
    const tag = item.trim();
    if (tag === "") {
      continue;
    }
    if (tag.length > 30) {
      throw new Error("单个工作流标签不能超过 30 个字符");
    }
    if (!result.includes(tag)) {
      result.push(tag);
    }
  }
  if (result.length > 12) {
    throw new Error("工作流标签不能超过 12 个");
  }
  return result;
}

function normalizeMetadata(input = {}, { base = null, meta = null, fallbackTitle = "", now = Date.now(), touch = true } = {}) {
  const source = isPlainObject(input) ? input : {};
  const previous = isPlainObject(base) ? base : {};
  const modesFallback = previous.modes ?? inferModes(meta);

  let title;
  if (source.title !== undefined) {
    if (typeof source.title !== "string") {
      throw new Error("工作流标题必须是文本");
    }
    title = source.title.trim();
    if (title === "") {
      throw new Error("请填写工作流标题");
    }
  } else if (typeof previous.title === "string" && previous.title !== "") {
    title = previous.title;
  } else {
    title = String(fallbackTitle ?? "").trim() || "我的工作流";
  }
  if (title.length > 120) {
    throw new Error("工作流标题不能超过 120 个字符");
  }

  let description = typeof previous.description === "string" ? previous.description : "";
  if (source.description !== undefined) {
    if (typeof source.description !== "string") {
      throw new Error("工作流说明必须是文本");
    }
    description = source.description.trim();
  }
  if (description.length > 1000) {
    throw new Error("工作流说明不能超过 1000 个字符");
  }

  let channel = typeof previous.channel === "string" && previous.channel !== "" ? previous.channel : "comfyui";
  if (source.channel !== undefined) {
    if (typeof source.channel !== "string") {
      throw new Error("工作流通道必须是文本");
    }
    channel = source.channel.trim() || "comfyui";
  }
  if (!CHANNEL_VALUES.has(channel)) {
    throw new Error(`未知的工作流通道：${channel}`);
  }

  let family = typeof previous.family === "string" ? previous.family : "";
  if (source.family !== undefined) {
    if (typeof source.family !== "string") {
      throw new Error("模型系列必须是文本");
    }
    family = source.family.trim();
  }
  if (family.length > 80) {
    throw new Error("模型系列不能超过 80 个字符");
  }

  const modes = normalizeModesValue(source.modes, modesFallback);
  const tags = normalizeTagsValue(source.tags, Array.isArray(previous.tags) ? previous.tags : []);

  const createdAt = Number.isFinite(previous.createdAt) ? previous.createdAt : now;
  return {
    title,
    description,
    channel,
    family,
    modes,
    tags,
    createdAt,
    updatedAt: touch ? now : Number.isFinite(previous.updatedAt) ? previous.updatedAt : createdAt,
  };
}

function storedMetadata(raw, name) {
  const meta = isPlainObject(raw?.meta) ? raw.meta : {};
  const fallback = {
    title: titleFromFilename(name),
    description: "",
    channel: "comfyui",
    family: "",
    modes: inferModes(meta),
    tags: [],
    createdAt: 0,
    updatedAt: 0,
  };
  const input = isPlainObject(raw?.metadata) ? raw.metadata : {};
  try {
    const normalized = normalizeMetadata(input, { meta, fallbackTitle: fallback.title, now: 0, touch: false });
    if (Number.isFinite(input.createdAt)) {
      normalized.createdAt = input.createdAt;
    }
    if (Number.isFinite(input.updatedAt)) {
      normalized.updatedAt = input.updatedAt;
    }
    return normalized;
  } catch {
    return { ...fallback, ...(isPlainObject(input) ? safeStoredFields(input, meta, fallback) : {}) };
  }
}

function safeStoredFields(input, meta, fallback) {
  const result = {};
  if (typeof input.title === "string" && input.title.trim() !== "") result.title = input.title.trim().slice(0, 120);
  if (typeof input.description === "string") result.description = input.description.trim().slice(0, 1000);
  if (typeof input.channel === "string" && CHANNEL_VALUES.has(input.channel)) result.channel = input.channel;
  if (typeof input.family === "string") result.family = input.family.trim().slice(0, 80);
  try {
    result.modes = normalizeModesValue(input.modes, fallback.modes);
  } catch {
    // 保留推导出的模式。
  }
  if (Array.isArray(input.tags)) {
    result.tags = input.tags
      .filter((item) => typeof item === "string" && item.trim() !== "")
      .map((item) => item.trim().slice(0, 30))
      .slice(0, 12);
  }
  for (const key of ["createdAt", "updatedAt"]) {
    if (Number.isFinite(input[key])) result[key] = input[key];
  }
  return result;
}

function summarizeMeta(meta) {
  const bindings = [];
  if (meta?.checkpoint !== undefined) bindings.push("检查点");
  if (meta?.unet !== undefined) bindings.push("UNet");
  if (meta?.clip !== undefined) bindings.push("CLIP");
  if (meta?.clip2 !== undefined) bindings.push("CLIP 2");
  if (meta?.vae !== undefined) bindings.push("VAE");
  if (meta?.image !== undefined) bindings.push("参考图");
  if (meta?.mask !== undefined) bindings.push("蒙版");
  return {
    prompt: typeof meta?.positive === "string",
    negative: typeof meta?.negative === "string",
    bindings,
    inputs: Object.keys(meta?.inputs ?? {}),
  };
}

function sourceId(value) {
  return Array.isArray(value) && typeof value[0] === "string" ? value[0] : null;
}

function findNode(workflow, predicate) {
  for (const [id, node] of Object.entries(workflow)) {
    if (node !== null && typeof node === "object" && typeof node.class_type === "string" && predicate(node)) {
      return [id, node];
    }
  }
  return null;
}

function linkedNode(workflow, value) {
  const id = sourceId(value);
  if (id === null || workflow[id] === undefined) {
    return null;
  }
  return [id, workflow[id]];
}

function textNodeFor(workflow, nodeId, visited = new Set()) {
  if (nodeId === null || nodeId === undefined || visited.has(nodeId)) {
    return null;
  }
  const node = workflow[nodeId];
  if (node === undefined || node.inputs === undefined) {
    return null;
  }
  if (node.class_type === "CLIPTextEncode" && node.inputs.text !== undefined) {
    return nodeId;
  }
  if (node.class_type === "ConditioningZeroOut") {
    return null;
  }
  visited.add(nodeId);
  for (const value of Object.values(node.inputs)) {
    const linked = sourceId(value);
    if (linked === null) {
      continue;
    }
    const found = textNodeFor(workflow, linked, visited);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

function derivedMeta(workflow) {
  const sampler = findNode(workflow, (node) =>
    node.class_type === "KSampler"
    || node.class_type === "KSamplerAdvanced"
    || node.class_type === "SamplerCustomAdvanced");
  if (sampler === null) {
    throw new Error("无法识别采样节点，请使用带 meta 的工作流或在 ComfyUI 中导出 API 格式");
  }
  const [samplerId, samplerNode] = sampler;
  const meta = { positive: "", inputs: {} };
  let image = null;
  if (samplerNode.class_type === "SamplerCustomAdvanced") {
    const guider = linkedNode(workflow, samplerNode.inputs.guider);
    if (guider === null) {
      throw new Error("无法识别自定义采样器的引导节点");
    }
    const [guiderId, guiderNode] = guider;
    const positiveSource = guiderNode.class_type === "CFGGuider"
      ? sourceId(guiderNode.inputs.positive)
      : sourceId(guiderNode.inputs.conditioning) ?? sourceId(guiderNode.inputs.positive);
    const positive = textNodeFor(workflow, positiveSource);
    if (positive === null) {
      throw new Error("无法识别正向提示词节点");
    }
    meta.positive = positive;
    if (guiderNode.class_type === "CFGGuider") {
      const negative = textNodeFor(workflow, sourceId(guiderNode.inputs.negative));
      if (negative !== null) {
        meta.negative = negative;
      }
      if (guiderNode.inputs.cfg !== undefined) {
        meta.inputs.cfgScale = [guiderId, "cfg"];
      }
    }
    const scheduler = linkedNode(workflow, samplerNode.inputs.sigmas);
    if (scheduler !== null && scheduler[1].inputs?.steps !== undefined) {
      meta.inputs.steps = [scheduler[0], "steps"];
    }
    const noise = linkedNode(workflow, samplerNode.inputs.noise);
    if (noise !== null) {
      if (noise[1].inputs?.noise_seed !== undefined) {
        meta.inputs.seed = [noise[0], "noise_seed"];
      } else if (noise[1].inputs?.seed !== undefined) {
        meta.inputs.seed = [noise[0], "seed"];
      }
    }
  } else {
    meta.positive = sourceId(samplerNode.inputs.positive);
    if (meta.positive === null) {
      throw new Error("无法识别正向提示词节点");
    }
    const negative = sourceId(samplerNode.inputs.negative);
    if (negative !== null) {
      meta.negative = negative;
    }
    image = findNode(workflow, (node) => node.class_type === "LoadImage");
    const mappings = [
      ["cfgScale", samplerNode.inputs.cfg],
      ["seed", samplerNode.inputs.seed ?? samplerNode.inputs.noise_seed],
      ["steps", samplerNode.inputs.steps],
      ["denoise", image === null ? undefined : samplerNode.inputs.denoise],
    ];
    for (const [name, present] of mappings) {
      if (present !== undefined && present !== null) {
        const key = name === "seed" && samplerNode.inputs.noise_seed !== undefined
          ? "noise_seed"
          : name === "seed"
            ? "seed"
            : name === "cfgScale"
              ? "cfg"
              : name;
        meta.inputs[name] = [samplerId, key];
      }
    }
  }
  const samplingTargets = findSamplingTargets(workflow);
  if (samplingTargets.sampler !== null) {
    meta.inputs.sampler = [samplingTargets.sampler.nodeId, samplingTargets.sampler.key];
  }
  if (samplingTargets.scheduler !== null) {
    meta.inputs.scheduler = [samplingTargets.scheduler.nodeId, samplingTargets.scheduler.key];
  }
  const prefix = findNode(workflow, (node) => node.class_type === "SaveImage" && typeof node.inputs.images !== "undefined");
  if (prefix !== null) {
    meta.prefix = prefix[0];
  }
  const latent = linkedNode(workflow, samplerNode.inputs.latent_image);
  if (latent !== null) {
    const [latentId, latentNode] = latent;
    if (latentNode.inputs?.width !== undefined) {
      meta.inputs.width = [latentId, "width"];
    }
    if (latentNode.inputs?.height !== undefined) {
      meta.inputs.height = [latentId, "height"];
    }
    if (latentNode.inputs?.batch_size !== undefined) {
      meta.inputs.batchSize = [latentId, "batch_size"];
    }
  }
  const checkpoint = findNode(workflow, (node) => node.class_type === "CheckpointLoaderSimple");
  if (checkpoint !== null) {
    meta.checkpoint = [checkpoint[0], "ckpt_name"];
  }
  const unet = findNode(workflow, (node) => MODEL_LOADER_FIELDS.has(node.class_type));
  if (unet !== null) {
    meta.unet = [unet[0], MODEL_LOADER_FIELDS.get(unet[1].class_type)];
  }
  const clip = findNode(workflow, (node) => node.class_type === "CLIPLoader" || node.class_type === "CLIPLoaderGGUF");
  if (clip !== null) {
    meta.clip = [clip[0], "clip_name"];
    if (clip[1].inputs?.type !== undefined) {
      meta.inputs.clipType = [clip[0], "type"];
    }
  }
  const dualClip = findNode(workflow, (node) =>
    node.class_type === "DualCLIPLoader" || node.class_type === "DualCLIPLoaderGGUF");
  if (dualClip !== null) {
    meta.clip = [dualClip[0], "clip_name1"];
    meta.clip2 = [dualClip[0], "clip_name2"];
    if (dualClip[1].inputs?.type !== undefined) {
      meta.inputs.clipType = [dualClip[0], "type"];
    }
  }
  const vae = findNode(workflow, (node) => node.class_type === "VAELoader");
  if (vae !== null) {
    meta.vae = [vae[0], "vae_name"];
  }
  if (image === null) {
    image = findNode(workflow, (node) => node.class_type === "LoadImage");
  }
  if (image !== null) {
    meta.image = image[0];
  }
  const mask = findNode(workflow, (node) => node.class_type === "LoadImageMask");
  if (mask !== null) {
    meta.mask = mask[0];
  }
  return meta;
}

function parseStructuredValue(value, label) {
  if (typeof value !== "string") {
    return value;
  }
  const text = value.trim();
  if (text === "") {
    throw new Error(`${label}不能为空`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} JSON 解析失败：${error.message}`);
  }
}

function looksLikeNodeWorkflow(value) {
  return isPlainObject(value)
    && Object.values(value).some((node) => isPlainObject(node) && typeof node.class_type === "string");
}

function isUiWorkflow(value) {
  return (Array.isArray(value) || isPlainObject(value))
    && isPlainObject(value)
    && Array.isArray(value.nodes)
    && (Array.isArray(value.links) || isPlainObject(value.links));
}

function validateWorkflow(workflow) {
  if (!isPlainObject(workflow)) {
    if (isUiWorkflow(workflow)) {
      throw new Error("请从 ComfyUI 导出 API 格式工作流，而不是界面格式");
    }
    throw new Error("工作流必须是节点对象");
  }
  if (isUiWorkflow(workflow) && !looksLikeNodeWorkflow(workflow)) {
    throw new Error("请从 ComfyUI 导出 API 格式工作流，而不是界面格式");
  }
  const entries = Object.entries(workflow);
  if (entries.length === 0) {
    throw new Error("工作流没有节点");
  }
  for (const [id, node] of entries) {
    if (node === null || typeof node !== "object" || Array.isArray(node) || typeof node.class_type !== "string" || node.class_type.trim() === "" || node.inputs === null || typeof node.inputs !== "object" || Array.isArray(node.inputs)) {
      throw new Error(`节点 ${id} 格式不正确`);
    }
  }
}

function validateMeta(meta, workflow = null) {
  if (meta === null || !isPlainObject(meta)) {
    throw new Error("工作流 meta 格式不正确");
  }
  if (typeof meta.positive !== "string" || meta.positive === "") {
    throw new Error("工作流缺少正向提示词绑定");
  }
  const nodeExists = (id) => workflow === null || workflow[id] !== undefined;
  const singleBindings = ["positive", "negative", "prefix", "image", "mask"];
  for (const key of singleBindings) {
    if (typeof meta[key] === "string" && !nodeExists(meta[key])) {
      throw new Error(`${key} 绑定到不存在的节点 ${meta[key]}`);
    }
  }
  for (const key of ["positive", "negative", "prefix", "image", "mask"]) {
    if (meta[key] !== undefined && typeof meta[key] !== "string" && meta[key] !== null) {
      throw new Error(`${key} 绑定必须是节点 ID 文本`);
    }
  }
  const targetBindings = ["checkpoint", "unet", "clip", "clip2", "vae"];
  for (const key of targetBindings) {
    const target = meta[key];
    if (target !== undefined && (!Array.isArray(target) || target.length !== 2 || typeof target[0] !== "string" || typeof target[1] !== "string" || !nodeExists(target[0]))) {
      throw new Error(`${key} 绑定格式不正确`);
    }
  }
  for (const key of ["loraModel", "loraClip"]) {
    if (meta[key] !== undefined && (typeof meta[key] !== "string" || !nodeExists(meta[key]))) {
      throw new Error(`${key} 绑定到不存在的节点 ${meta[key]}`);
    }
  }
  if (!isPlainObject(meta.inputs ?? {})) {
    throw new Error("工作流 inputs 绑定格式不正确");
  }
  for (const [name, target] of Object.entries(meta.inputs ?? {})) {
    if (typeof name !== "string" || name.trim() === "") {
      throw new Error("工作流变量名称不能为空");
    }
    if (!Array.isArray(target)) {
      throw new Error(`变量 ${name} 的绑定格式不正确`);
    }
    const list = Array.isArray(target[0]) ? target : [target];
    for (const item of list) {
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || typeof item[1] !== "string") {
        throw new Error("工作流变量绑定格式不正确");
      }
      if (!nodeExists(item[0])) {
        throw new Error(`变量 ${name} 绑定到不存在的节点 ${item[0]}`);
      }
    }
  }
}

function resolveWorkflowValue(value) {
  const parsed = parseStructuredValue(value, "工作流");
  if (
    isPlainObject(parsed)
    && isPlainObject(parsed.workflow)
    && !looksLikeNodeWorkflow(parsed)
    && !isUiWorkflow(parsed)
    && (parsed.meta === undefined || isPlainObject(parsed.meta))
  ) {
    return { workflow: parsed.workflow, meta: parsed.meta, wrapped: true };
  }
  return { workflow: parsed, meta: undefined, wrapped: false };
}

function resolveMetaValue(value) {
  const parsed = parseStructuredValue(value, "工作流 meta");
  if (!isPlainObject(parsed)) {
    throw new Error("工作流 meta 必须是对象");
  }
  return parsed;
}

function analyzeStructure(workflow, meta, metadata) {
  const nodes = [];
  const nodeTypes = {};
  const dangling = [];
  for (const [id, node] of Object.entries(workflow)) {
    nodes.push({ id, classType: node.class_type });
    nodeTypes[node.class_type] = (nodeTypes[node.class_type] ?? 0) + 1;
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && workflow[value[0]] === undefined) {
        dangling.push({ node: id, input, target: value[0] });
      }
    }
  }
  const hasSaveImage = nodes.some((node) => node.classType === "SaveImage");
  const modelBindings = ["checkpoint", "unet", "clip", "clip2", "vae"].filter((key) => meta?.[key] !== undefined);
  const requiredInputs = {
    prompt: meta?.positive !== undefined,
    negativePrompt: meta?.negative !== undefined,
    referenceImage: meta?.image !== undefined,
    mask: meta?.mask !== undefined,
    models: modelBindings,
    variables: Object.keys(meta?.inputs ?? {}),
  };
  const warnings = [];
  if (!hasSaveImage) {
    warnings.push("未找到 SaveImage 输出节点，生成结果可能无法收集。");
  }
  for (const item of dangling.slice(0, 8)) {
    warnings.push(`节点 ${item.node} 的输入 ${item.input} 指向不存在的节点 ${item.target}。`);
  }
  if (dangling.length > 8) {
    warnings.push(`还有 ${dangling.length - 8} 个指向不存在节点的输入引用。`);
  }
  if (meta !== undefined && meta !== null) {
    if (meta.negative === undefined) {
      warnings.push("未绑定负向提示词节点，负向提示词将不会生效。");
    }
    if (modelBindings.length === 0) {
      warnings.push("未绑定模型加载节点，将直接使用工作流中写死的模型文件。");
    }
    for (const [name, target] of Object.entries(meta.inputs ?? {})) {
      if (!VARIABLE_KEYS.has(name)) {
        warnings.push(`变量 ${name} 不会被生成参数自动写入，请确认 meta.inputs 中的键名。`);
      }
      const targets = Array.isArray(target[0]) ? target : [target];
      for (const item of targets) {
        if (!Array.isArray(item) || item.length !== 2) {
          continue;
        }
        const node = workflow[item[0]];
        if (node !== undefined && !Object.hasOwn(node.inputs ?? {}, item[1])) {
          warnings.push(`变量 ${name} 指向节点 ${item[0]} 的输入 ${item[1]}，但节点没有该输入。`);
        }
      }
    }
    for (const key of ["checkpoint", "unet", "clip", "clip2", "vae"]) {
      const target = meta[key];
      if (!Array.isArray(target) || target.length !== 2) {
        continue;
      }
      const node = workflow[target[0]];
      if (node !== undefined && !Object.hasOwn(node.inputs ?? {}, target[1])) {
        warnings.push(`模型绑定 ${key} 指向节点 ${target[0]} 的输入 ${target[1]}，但节点没有该输入。`);
      }
    }
    if (metadata !== undefined && metadata !== null) {
      const modes = Array.isArray(metadata.modes) ? metadata.modes : [];
      if (modes.includes("edits") && meta.image === undefined) {
        warnings.push("标记支持图生图，但工作流未绑定参考图节点。");
      }
      if (modes.includes("inpaint") && meta.mask === undefined) {
        warnings.push("标记支持局部重绘，但工作流未绑定蒙版节点。");
      }
      if (modes.includes("generations") && meta.image !== undefined && meta.mask === undefined) {
        warnings.push("标记支持文生图，但工作流需要参考图输入。");
      }
    }
  }
  return {
    nodeCount: nodes.length,
    nodes,
    nodeTypes,
    outputs: hasSaveImage ? ["SaveImage"] : [],
    danglingLinks: dangling,
    requiredInputs,
    warnings,
  };
}

export function summarizeMetaBindings(meta) {
  return summarizeMeta(meta);
}

function validateWorkflowDocument({ workflow, meta, metadata, deriveMeta = false, hasExplicitMeta = true, hasWorkflow = true } = {}) {
  const errors = [];
  const warnings = [];
  let workflowValue = workflow;
  let metaValue = meta;
  let metaDerived = false;
  let structure = null;

  try {
    if (!hasWorkflow) {
      throw new Error("缺少工作流内容");
    }
    validateWorkflow(workflowValue);
  } catch (error) {
    errors.push(error.message);
  }

  if (errors.length === 0) {
    try {
      if (hasExplicitMeta && metaValue !== null && metaValue !== undefined) {
        validateMeta(metaValue, workflowValue);
      } else if (deriveMeta || metaValue === undefined || metaValue === null) {
        metaValue = derivedMeta(workflowValue);
        metaDerived = true;
        validateMeta(metaValue, workflowValue);
      } else {
        validateMeta(metaValue, workflowValue);
      }
    } catch (error) {
      errors.push(error.message);
    }
  } else {
    metaValue = null;
  }

  let metadataValue = null;
  if (metadata !== undefined) {
    try {
      metadataValue = normalizeMetadata(metadata, { meta: metaValue, fallbackTitle: "" });
    } catch (error) {
      errors.push(error.message);
    }
  }

  if (errors.length === 0) {
    structure = analyzeStructure(workflowValue, metaValue, metadataValue);
    warnings.push(...structure.warnings);
  }

  return {
    valid: errors.length === 0,
    error: errors[0] ?? null,
    errors,
    warnings,
    metaDerived,
    metadata: metadataValue,
    bindings: metaValue === null ? null : summarizeMeta(metaValue),
    analysis: structure,
    meta: metaValue,
  };
}

export function validateWorkflowInput(input = {}) {
  const body = isPlainObject(input) ? input : {};
  let existing = null;
  const name = typeof body.name === "string" && body.name.trim() !== "" ? workflowName(body.name) : null;
  if (name !== null) {
    try {
      existing = readEntry(name);
    } catch {
      existing = null;
    }
  }

  let workflow = null;
  let hasWorkflow = false;
  let meta = undefined;
  let hasExplicitMeta = false;
  const metadata = extractMetadataInput(body);
  const hasMetadataInput = Object.keys(metadata).length > 0;

  try {
    if (body.workflow !== undefined && body.workflow !== null) {
      const resolved = resolveWorkflowValue(body.workflow);
      workflow = resolved.workflow;
      hasWorkflow = true;
      if (resolved.wrapped) {
        meta = resolved.meta;
        hasExplicitMeta = meta !== undefined && meta !== null;
      }
    } else if (existing !== null) {
      workflow = existing.raw.workflow;
      hasWorkflow = true;
      meta = existing.raw.meta;
      hasExplicitMeta = true;
    }
    if (body.meta === null) {
      hasExplicitMeta = false;
      meta = null;
    } else if (body.meta !== undefined) {
      meta = resolveMetaValue(body.meta);
      hasExplicitMeta = true;
    }
  } catch (error) {
    return {
      valid: false,
      error: error.message,
      errors: [error.message],
      warnings: [],
      metaDerived: false,
      metadata: null,
      bindings: null,
      analysis: null,
    };
  }

  const baseMetadata = existing === null
    ? null
    : storedMetadata(existing.raw, existing.name);
  let metadataForValidation = undefined;
  if (hasMetadataInput || existing !== null) {
    try {
      metadataForValidation = normalizeMetadata(metadata, {
        base: baseMetadata,
        meta: isPlainObject(meta) ? meta : existing?.raw?.meta,
        fallbackTitle: existing === null ? "" : storedMetadata(existing.raw, existing.name).title,
      });
    } catch (error) {
      return {
        valid: false,
        error: error.message,
        errors: [error.message],
        warnings: [],
        metaDerived: false,
        metadata: null,
        bindings: null,
        analysis: null,
      };
    }
  }

  const derived = body.deriveMeta === true || !hasExplicitMeta;
  const result = validateWorkflowDocument({
    workflow,
    meta,
    metadata: metadataForValidation,
    deriveMeta: derived,
    hasExplicitMeta,
    hasWorkflow,
  });
  return result;
}

function inspectRaw(name, source, raw, bytes, updatedAt) {
  const workflow = raw?.workflow;
  const meta = raw?.meta;
  const metadata = storedMetadata(raw, name);
  if (!isPlainObject(workflow)) {
    return {
      name,
      source,
      valid: false,
      error: "工作流格式不正确",
      bytes,
      updatedAt,
      nodes: 0,
      metadata,
      bindings: summarizeMeta(isPlainObject(meta) ? meta : {}),
      warnings: [],
    };
  }
  let error = null;
  let warnings = [];
  try {
    validateWorkflow(workflow);
    validateMeta(meta, workflow);
    warnings = analyzeStructure(workflow, meta, metadata).warnings;
  } catch (caught) {
    error = caught.message;
  }
  return {
    name,
    source,
    valid: error === null,
    error,
    bytes,
    updatedAt,
    nodes: Object.keys(workflow).length,
    metadata,
    bindings: summarizeMeta(isPlainObject(meta) ? meta : {}),
    warnings,
  };
}

function inspectFile(name, source, file) {
  let info;
  try {
    info = statSync(file);
  } catch {
    return {
      name,
      source,
      valid: false,
      error: "文件不存在",
      bytes: 0,
      updatedAt: null,
      nodes: 0,
      metadata: storedMetadata(null, name),
      bindings: summarizeMeta({}),
      warnings: [],
    };
  }
  let raw;
  try {
    raw = readJson(file);
  } catch (error) {
    return {
      name,
      source,
      valid: false,
      error: error.message,
      bytes: info.size,
      updatedAt: info.mtime.toISOString(),
      nodes: 0,
      metadata: storedMetadata(null, name),
      bindings: summarizeMeta({}),
      warnings: [],
    };
  }
  return inspectRaw(name, source, raw, info.size, info.mtime.toISOString());
}

function inspectDocument(item) {
  const bytes = Buffer.byteLength(JSON.stringify(item.data), "utf8");
  return inspectRaw(item.name, "user", item.data, bytes, new Date(item.updatedAt).toISOString());
}

function workflowFiles() {
  const items = new Map();
  let names;
  try {
    names = readdirSync(WORKFLOW_DIR).filter((name) => name.endsWith(".json")).sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    items.set(name, { name, source: "builtin" });
  }
  for (const item of listDocuments(DOCUMENT_KIND, MACHINE)) {
    if (!items.has(item.name)) {
      items.set(item.name, { name: item.name, source: "user", document: item });
    }
  }
  return [...items.values()];
}

function templateUsageMap(templates) {
  const usage = new Map();
  for (const template of templates ?? []) {
    const names = new Set();
    if (typeof template.workflow === "string") {
      names.add(template.workflow);
    }
    for (const name of Object.values(template.workflows ?? {})) {
      if (typeof name === "string") {
        names.add(name);
      }
    }
    for (const name of names) {
      const list = usage.get(name) ?? [];
      if (!list.some((item) => item.id === template.id)) {
        list.push({ id: template.id, title: template.title, channel: template.channel, kind: template.kind, source: template.source ?? "builtin" });
      }
      usage.set(name, list);
    }
  }
  return usage;
}

function attachUsageWithMap(item, templateUsage, modelUsage) {
  const models = modelUsage.get(item.name) ?? [];
  const templateRefs = templateUsage.get(item.name) ?? [];
  return {
    ...item,
    usedBy: {
      models,
      templates: templateRefs,
      count: models.length + templateRefs.length,
    },
    usedByModels: models,
  };
}

function attachUsage(item, templates, modelUsage) {
  return attachUsageWithMap(item, templateUsageMap(templates), modelUsage);
}

export function listWorkflows(templates = []) {
  const modelUsage = workflowModelUsage();
  const templateUsage = templateUsageMap(templates);
  return workflowFiles().map((item) => {
    const inspected = item.source === "builtin"
      ? inspectFile(item.name, "builtin", path.join(WORKFLOW_DIR, item.name))
      : inspectDocument(item.document);
    return attachUsageWithMap(inspected, templateUsage, modelUsage);
  });
}

function readEntry(name) {
  const file = workflowName(name);
  const entry = workflowFiles().find((item) => item.name === file);
  if (entry === undefined) {
    throw new Error(`工作流不存在：${file}`);
  }
  if (entry.source === "builtin") {
    const raw = readJson(path.join(WORKFLOW_DIR, entry.name));
    return { ...entry, raw: { meta: raw?.meta, workflow: raw?.workflow }, metadata: storedMetadata(raw, entry.name) };
  }
  return { ...entry, raw: entry.document.data, metadata: storedMetadata(entry.document.data, entry.name) };
}

export function workflowDetail(name, templates = []) {
  const file = workflowName(name);
  const entry = workflowFiles().find((item) => item.name === file);
  if (entry === undefined) {
    throw new Error(`工作流不存在：${file}`);
  }
  const modelUsage = workflowModelUsage();
  let raw;
  let item;
  if (entry.source === "builtin") {
    const sourceFile = path.join(WORKFLOW_DIR, entry.name);
    try {
      raw = readJson(sourceFile);
      item = inspectFile(entry.name, "builtin", sourceFile);
    } catch (error) {
      const inspected = inspectFile(entry.name, "builtin", sourceFile);
      const empty = {
        ...inspected,
        valid: false,
        error: inspected.error ?? `内置工作流读取失败：${error.message}`,
        metadata: storedMetadata(null, entry.name),
        bindings: summarizeMeta({}),
      };
      return attachUsage({
        ...empty,
        meta: {},
        workflow: {},
        validation: {
          valid: false,
          errors: [empty.error],
          warnings: [],
          analysis: null,
          bindings: empty.bindings,
        },
      }, templates, modelUsage);
    }
  } else {
    raw = entry.document.data;
    item = inspectDocument(entry.document);
  }
  const workflow = isPlainObject(raw?.workflow) ? raw.workflow : {};
  const meta = isPlainObject(raw?.meta) ? raw.meta : {};
  let validation;
  if (item.valid) {
    const structure = analyzeStructure(workflow, meta, item.metadata);
    validation = {
      valid: true,
      error: null,
      errors: [],
      warnings: structure.warnings,
      analysis: structure,
      bindings: item.bindings,
    };
  } else {
    validation = {
      valid: false,
      error: item.error,
      errors: [item.error ?? "工作流格式不正确"],
      warnings: item.warnings ?? [],
      analysis: null,
      bindings: item.bindings,
    };
  }
  return attachUsage({ ...item, meta, workflow, validation }, templates, modelUsage);
}

export function loadWorkflow(name) {
  const file = workflowName(name);
  const builtin = path.join(WORKFLOW_DIR, file);
  const raw = existsSync(builtin) ? readJson(builtin) : readDocument(DOCUMENT_KIND, file, MACHINE);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`工作流不存在：${file}`);
  }
  if (typeof raw.workflow !== "object" || raw.workflow === null) {
    throw new Error(`工作流格式不正确：${file}`);
  }
  return { meta: raw.meta ?? {}, workflow: raw.workflow };
}

function writeUserWorkflow(file, data) {
  writeDocument(DOCUMENT_KIND, file, data, { scope: MACHINE });
}

function readRawSource(name) {
  const entry = readEntry(name);
  if (!isPlainObject(entry.raw) || !isPlainObject(entry.raw.workflow)) {
    throw new Error(`工作流源文件格式不正确：${entry.name}`);
  }
  return entry;
}

function buildMetadataForSave(body, { base = null, meta = null, fallbackTitle = "", now = Date.now() } = {}) {
  const input = extractMetadataInput(body);
  return normalizeMetadata(input, { base, meta, fallbackTitle, now });
}

function pickExplicitMeta(body, resolved) {
  // 返回 { provided, value }；value 可能是解析后的对象或 null（显式自动推导）。
  if (body.meta === null) {
    return { provided: true, value: null };
  }
  if (body.meta !== undefined) {
    return { provided: true, value: resolveMetaValue(body.meta) };
  }
  if (resolved.wrapped && resolved.meta !== undefined) {
    if (resolved.meta === null) {
      return { provided: true, value: null };
    }
    return { provided: true, value: resolveMetaValue(resolved.meta) };
  }
  return { provided: false, value: undefined };
}

export async function createWorkflow(input = {}) {
  const body = isPlainObject(input) ? input : {};
  let source = null;
  let baseMetadata = null;
  let fallbackTitle = "";
  let scaffoldId = null;

  if (typeof body.copyFrom === "string" && body.copyFrom.trim() !== "") {
    source = readRawSource(body.copyFrom);
    baseMetadata = { ...storedMetadata(source.raw, source.name), createdAt: undefined, updatedAt: undefined };
    fallbackTitle = `${baseMetadata.title} 副本`;
  } else if (typeof body.scaffold === "string" && body.scaffold.trim() !== "") {
    const scaffold = workflowScaffolds().find((item) => item.id === body.scaffold.trim());
    if (scaffold === undefined) {
      throw new Error(`未知的起步模板：${body.scaffold}`);
    }
    scaffoldId = scaffold.id;
    source = { raw: { meta: scaffold.meta, workflow: scaffold.workflow } };
    baseMetadata = {
      title: scaffold.title,
      description: scaffold.description,
      channel: scaffold.channel,
      family: scaffold.family,
      modes: scaffold.modes,
      tags: scaffold.tags,
    };
    fallbackTitle = scaffold.title;
  }

  let workflow;
  let meta;
  const hasWorkflowInput = body.workflow !== undefined && body.workflow !== null;
  let resolved = null;
  if (hasWorkflowInput) {
    resolved = resolveWorkflowValue(body.workflow);
    workflow = resolved.workflow;
    validateWorkflow(workflow);
    const explicit = pickExplicitMeta(body, resolved);
    if (explicit.provided && explicit.value !== null) {
      meta = explicit.value;
    } else if (explicit.provided && explicit.value === null) {
      meta = derivedMeta(workflow);
    } else if (source !== null && body.deriveMeta !== true) {
      try {
        validateMeta(source.raw.meta, workflow);
        meta = structuredClone(source.raw.meta);
      } catch {
        meta = derivedMeta(workflow);
      }
    } else {
      meta = derivedMeta(workflow);
    }
  } else {
    if (source === null) {
      throw new Error("请选择起步模板或提供 API 格式工作流 JSON");
    }
    workflow = structuredClone(source.raw.workflow);
    validateWorkflow(workflow);
    const explicit = pickExplicitMeta(body, { wrapped: false });
    if (explicit.provided && explicit.value !== null) {
      meta = explicit.value;
    } else if (explicit.provided && explicit.value === null) {
      meta = derivedMeta(workflow);
    } else if (body.deriveMeta === true) {
      meta = derivedMeta(workflow);
    } else {
      meta = structuredClone(source.raw.meta);
    }
  }
  validateMeta(meta, workflow);

  const metadata = buildMetadataForSave(body, {
    base: baseMetadata,
    meta,
    fallbackTitle: fallbackTitle || "我的工作流",
    now: Date.now(),
  });

  let file;
  if (typeof body.name === "string" && body.name.trim() !== "") {
    file = assertNewWorkflowName(body.name);
    if (builtinExists(file)) {
      throw new Error(`内置工作流名称不能占用：${file}`);
    }
    if (userDocumentExists(file)) {
      throw new Error(`工作流已存在：${file}`);
    }
  } else {
    file = nextAvailableName(filenameFromTitle(metadata.title));
  }

  const data = { metadata, meta, workflow };
  writeUserWorkflow(file, data);
  const detail = workflowDetail(file);
  return scaffoldId === null ? detail : { ...detail, scaffoldId };
}

export async function updateWorkflow(input = {}) {
  const body = isPlainObject(input) ? input : {};
  const file = workflowName(body.name);
  if (builtinExists(file)) {
    throw new Error("内置工作流不可直接编辑，请先复制为我的工作流");
  }
  if (!userDocumentExists(file)) {
    throw new Error(`工作流不存在：${file}`);
  }
  const raw = readDocument(DOCUMENT_KIND, file, MACHINE);
  const baseMetadata = storedMetadata(raw, file);
  let workflow = raw?.workflow;
  let meta = raw?.meta;
  if (!isPlainObject(workflow)) {
    throw new Error("工作流格式不正确");
  }
  validateWorkflow(workflow);

  let resolved = null;
  const hasWorkflowInput = body.workflow !== undefined && body.workflow !== null;
  if (hasWorkflowInput) {
    resolved = resolveWorkflowValue(body.workflow);
    const nextWorkflow = resolved.workflow;
    validateWorkflow(nextWorkflow);
    const explicit = pickExplicitMeta(body, resolved);
    if (explicit.provided && explicit.value !== null) {
      meta = explicit.value;
    } else if (explicit.provided && explicit.value === null) {
      meta = derivedMeta(nextWorkflow);
    } else if (body.deriveMeta === true) {
      meta = derivedMeta(nextWorkflow);
    } else {
      let preserved = false;
      if (isPlainObject(meta)) {
        try {
          validateMeta(meta, nextWorkflow);
          preserved = true;
        } catch {
          preserved = false;
        }
      }
      if (!preserved) {
        meta = derivedMeta(nextWorkflow);
      }
    }
    workflow = nextWorkflow;
  } else {
    const explicit = body.meta !== undefined ? pickExplicitMeta(body, { wrapped: false }) : { provided: false };
    if (explicit.provided && explicit.value !== null) {
      meta = explicit.value;
    } else if (explicit.provided && explicit.value === null) {
      meta = derivedMeta(workflow);
    } else if (body.deriveMeta === true) {
      meta = derivedMeta(workflow);
    }
  }
  validateMeta(meta, workflow);

  const metadata = buildMetadataForSave(body, {
    base: baseMetadata,
    meta,
    fallbackTitle: baseMetadata.title,
    now: Date.now(),
  });

  writeUserWorkflow(file, { metadata, meta, workflow });
  return workflowDetail(file);
}

export async function renameWorkflow(input = {}) {
  const body = isPlainObject(input) ? input : {};
  const file = workflowName(body.name);
  if (builtinExists(file)) {
    throw new Error("内置工作流不能重命名，请先复制为我的工作流");
  }
  if (!userDocumentExists(file)) {
    throw new Error(`工作流不存在：${file}`);
  }
  const raw = readDocument(DOCUMENT_KIND, file, MACHINE);
  const previousMetadata = storedMetadata(raw, file);
  const hasTitle = body.title !== undefined || (isPlainObject(body.metadata) && body.metadata.title !== undefined);
  const metadataInput = {};
  if (hasTitle) {
    metadataInput.title = body.title !== undefined ? body.title : body.metadata.title;
  }
  const metadata = buildMetadataForSave({ metadata: metadataInput }, {
    base: previousMetadata,
    meta: raw?.meta,
    fallbackTitle: previousMetadata.title,
    now: Date.now(),
  });

  const explicitName = typeof body.newName === "string" && body.newName.trim() !== ""
    ? body.newName
    : typeof body.filename === "string" && body.filename.trim() !== ""
      ? body.filename
      : null;
  if (explicitName === null && !hasTitle) {
    throw new Error("请填写新的工作流名称");
  }

  let target;
  if (explicitName !== null) {
    target = assertNewWorkflowName(explicitName);
    if (target !== file) {
      if (builtinExists(target)) {
        throw new Error(`内置工作流名称不能占用：${target}`);
      }
      if (userDocumentExists(target)) {
        throw new Error(`工作流已存在：${target}`);
      }
    }
  } else if (hasTitle) {
    const derived = filenameFromTitle(metadata.title);
    if (derived === file) {
      target = file;
    } else {
      target = nextAvailableName(derived);
    }
  } else {
    target = file;
  }

  if (target === file) {
    writeUserWorkflow(file, { ...raw, metadata, meta: raw.meta, workflow: raw.workflow });
    return { ...workflowDetail(file), renamed: false, oldName: file, name: file, updatedModels: [] };
  }

  const updatedModels = transaction(() => {
    const doc = listDocuments(DOCUMENT_KIND, MACHINE).find((item) => item.name === file) ?? null;
    writeUserWorkflow(target, { ...raw, metadata, meta: raw.meta, workflow: raw.workflow });
    deleteDocument(DOCUMENT_KIND, file, MACHINE);
    return renameWorkflowModelReferences(file, target);
  });
  const detail = workflowDetail(target);
  return {
    ...detail,
    renamed: true,
    oldName: file,
    name: target,
    updatedModels,
  };
}

export async function importWorkflow({ name, workflow, meta = null, replace = false, metadata = undefined, ...rest } = {}) {
  const file = assertNewWorkflowName(name);
  if (builtinExists(file)) {
    throw new Error(`内置工作流不能覆盖：${file}`);
  }
  if (userDocumentExists(file) && replace !== true) {
    throw new Error(`工作流已存在：${file}`);
  }
  let parsed;
  try {
    parsed = resolveWorkflowValue(workflow);
  } catch (error) {
    throw error;
  }
  const content = parsed.workflow;
  if (content === null || typeof content !== "object" || Array.isArray(content)) {
    if (content !== null && typeof content === "object" && Array.isArray(content.nodes)) {
      throw new Error("请从 ComfyUI 导出 API 格式工作流，而不是界面格式");
    }
    throw new Error("工作流内容必须是 API 格式 JSON 对象");
  }
  validateWorkflow(content);

  const explicitMeta = meta !== null && meta !== undefined
    ? resolveMetaValue(meta)
    : parsed.wrapped && parsed.meta !== undefined && parsed.meta !== null
      ? resolveMetaValue(parsed.meta)
      : null;
  let bindings;
  if (explicitMeta !== null) {
    validateMeta(explicitMeta, content);
    bindings = explicitMeta;
  } else if (parsed.wrapped && parsed.meta === null) {
    bindings = derivedMeta(content);
    validateMeta(bindings, content);
  } else {
    bindings = derivedMeta(content);
    validateMeta(bindings, content);
  }

  const existing = replace === true && userDocumentExists(file) ? readDocument(DOCUMENT_KIND, file, MACHINE) : null;
  const baseMetadata = existing === null ? null : storedMetadata(existing, file);
  const body = { ...rest, metadata };
  const nextMetadata = normalizeMetadata(extractMetadataInput(body), {
    base: baseMetadata,
    meta: bindings,
    fallbackTitle: titleFromFilename(file),
    now: Date.now(),
  });
  const data = { metadata: nextMetadata, meta: bindings, workflow: content };
  writeUserWorkflow(file, data);
  return workflowDetail(file);
}

export async function copyWorkflow(name, options = {}) {
  const sourceEntry = readRawSource(name);
  const source = sourceEntry.name;
  const raw = sourceEntry.raw;
  if (!isPlainObject(raw.workflow)) {
    throw new Error("来源工作流格式不正确");
  }
  validateWorkflow(raw.workflow);
  validateMeta(raw.meta, raw.workflow);

  const baseMetadata = { ...storedMetadata(raw, source), createdAt: undefined, updatedAt: undefined };
  const input = isPlainObject(options.metadata) ? { ...options.metadata } : {};
  if (options.title !== undefined) {
    input.title = options.title;
  }
  if (input.title === undefined) {
    input.title = `${baseMetadata.title} 副本`;
  }
  const metadata = normalizeMetadata(input, {
    base: baseMetadata,
    meta: raw.meta,
    fallbackTitle: `${baseMetadata.title} 副本`,
    now: Date.now(),
  });

  const explicitTarget = typeof options.targetName === "string" && options.targetName.trim() !== ""
    ? options.targetName
    : typeof options.newName === "string" && options.newName.trim() !== ""
      ? options.newName
      : null;
  let target;
  if (explicitTarget !== null) {
    target = assertNewWorkflowName(explicitTarget);
    if (builtinExists(target)) {
      throw new Error(`内置工作流名称不能占用：${target}`);
    }
    if (userDocumentExists(target)) {
      throw new Error(`工作流已存在：${target}`);
    }
  } else if (options.title !== undefined) {
    target = nextAvailableName(filenameFromTitle(metadata.title));
  } else {
    const stem = source.slice(0, -".json".length);
    target = nextAvailableName(`${stem}-copy.json`);
  }
  writeUserWorkflow(target, {
    metadata,
    meta: structuredClone(raw.meta),
    workflow: structuredClone(raw.workflow),
  });
  return workflowDetail(target);
}

export async function deleteUserWorkflow(name) {
  const file = workflowName(name);
  if (builtinExists(file)) {
    throw new Error(`内置工作流不能删除：${file}`);
  }
  if (!userDocumentExists(file)) {
    throw new Error(`工作流不存在：${file}`);
  }
  const raw = readDocument(DOCUMENT_KIND, file, MACHINE);
  const metadata = storedMetadata(raw, file);
  const usage = workflowModelUsage().get(file) ?? [];
  if (usage.length > 0) {
    const names = usage.map((item) => item.label || item.id).join("、");
    throw new Error(`无法删除工作流「${metadata.title}」：正被自定义模型使用（${names}）。请先在模型编辑中改绑其他工作流。`);
  }
  deleteDocument(DOCUMENT_KIND, file, MACHINE);
  return { name: file, deleted: true };
}

export function workflowScaffolds() {
  return SCAFFOLD_DEFINITIONS.map((definition) => {
    let raw = null;
    try {
      raw = readJson(path.join(WORKFLOW_DIR, definition.workflowName));
    } catch {
      raw = null;
    }
    if (!isPlainObject(raw) || !isPlainObject(raw.workflow) || !isPlainObject(raw.meta)) {
      return null;
    }
    return {
      id: definition.id,
      title: definition.title,
      description: definition.description,
      channel: definition.channel ?? "comfyui",
      family: definition.family,
      modes: [...definition.modes],
      tags: [...definition.tags],
      workflowName: definition.workflowName,
      meta: structuredClone(raw.meta),
      workflow: structuredClone(raw.workflow),
      metadata: {
        title: definition.title,
        description: definition.description,
        channel: "comfyui",
        family: definition.family,
        modes: [...definition.modes],
        tags: [...definition.tags],
      },
      bindings: summarizeMeta(raw.meta),
    };
  }).filter((item) => item !== null);
}

export function workflowMetadataShape() {
  return {
    channels: WORKFLOW_CHANNELS.map((item) => ({ ...item })),
    modes: WORKFLOW_MODES.map((item) => ({ ...item })),
  };
}
