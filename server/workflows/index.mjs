// ComfyUI 工作流库：内置工作流与用户导入的 API 工作流。
//
// 用户导入 ComfyUI 的 API 格式工作流时，常见节点可以自动生成变量绑定；
// 已带 meta 的工作流按原绑定保存。界面工作流格式（nodes/links）不在此处解析。

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { deleteDocument, documentExists, listDocuments, readDocument, writeDocument } from "../core/documents.mjs";
import { WORKFLOW_DIR } from "../core/paths.mjs";
import { machineScope } from "../core/scopes.mjs";
import { MODEL_LOADER_FIELDS } from "../models/model-profiles.mjs";

const DOCUMENT_KIND = "workflow";
const MACHINE = machineScope();

function workflowName(value, label = "工作流") {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "" || text !== path.basename(text) || !text.endsWith(".json") || text.includes("\0")) {
    throw new Error(`${label}必须是 JSON 文件名`);
  }
  return text;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function workflowExists(name) {
  const file = workflowName(name);
  return existsSync(path.join(WORKFLOW_DIR, file)) || documentExists(DOCUMENT_KIND, file, MACHINE);
}

function summarizeMeta(meta) {
  const bindings = [];
  if (meta.checkpoint !== undefined) bindings.push("检查点");
  if (meta.unet !== undefined) bindings.push("UNet");
  if (meta.clip !== undefined) bindings.push("CLIP");
  if (meta.clip2 !== undefined) bindings.push("CLIP 2");
  if (meta.vae !== undefined) bindings.push("VAE");
  if (meta.image !== undefined) bindings.push("参考图");
  if (meta.mask !== undefined) bindings.push("蒙版");
  return {
    prompt: typeof meta.positive === "string",
    negative: typeof meta.negative === "string",
    bindings,
    inputs: Object.keys(meta.inputs ?? {}),
  };
}

function inspectRaw(name, source, raw, bytes, updatedAt) {
  const workflow = raw?.workflow;
  const meta = raw?.meta;
  if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow)) {
    return { name, source, valid: false, error: "工作流格式不正确", bytes, updatedAt, nodes: 0 };
  }
  let error = null;
  try {
    validateWorkflow(workflow);
    validateMeta(meta, workflow);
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
    bindings: summarizeMeta(meta ?? {}),
  };
}

function inspectFile(name, source, file) {
  let info;
  try {
    info = statSync(file);
  } catch {
    return { name, source, valid: false, error: "文件不存在", bytes: 0, updatedAt: null, nodes: 0 };
  }
  let raw;
  try {
    raw = readJson(file);
  } catch (error) {
    return { name, source, valid: false, error: error.message, bytes: info.size, updatedAt: info.mtime.toISOString(), nodes: 0 };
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

export function listWorkflows() {
  return workflowFiles().map((item) => item.source === "builtin"
    ? inspectFile(item.name, "builtin", path.join(WORKFLOW_DIR, item.name))
    : inspectDocument(item.document));
}

export function workflowDetail(name) {
  const file = workflowName(name);
  const entry = workflowFiles().find((item) => item.name === file);
  if (entry === undefined) {
    throw new Error(`工作流不存在：${file}`);
  }
  const raw = entry.source === "builtin"
    ? readJson(path.join(WORKFLOW_DIR, entry.name))
    : entry.document.data;
  const item = entry.source === "builtin"
    ? inspectFile(entry.name, "builtin", path.join(WORKFLOW_DIR, entry.name))
    : inspectDocument(entry.document);
  return { ...item, meta: raw?.meta ?? {}, workflow: raw?.workflow ?? {} };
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

function validateWorkflow(workflow) {
  if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow)) {
    throw new Error("工作流必须是节点对象");
  }
  const entries = Object.entries(workflow);
  if (entries.length === 0) {
    throw new Error("工作流没有节点");
  }
  for (const [id, node] of entries) {
    if (node === null || typeof node !== "object" || typeof node.class_type !== "string" || node.inputs === null || typeof node.inputs !== "object") {
      throw new Error(`节点 ${id} 格式不正确`);
    }
  }
}

function validateMeta(meta, workflow = null) {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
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
  const targetBindings = ["checkpoint", "unet", "clip", "clip2", "vae"];
  for (const key of targetBindings) {
    const target = meta[key];
    if (target !== undefined && (!Array.isArray(target) || target.length !== 2 || !nodeExists(target[0]))) {
      throw new Error(`${key} 绑定格式不正确`);
    }
  }
  for (const [name, target] of Object.entries(meta.inputs ?? {})) {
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

function writeUserWorkflow(file, bindings, workflow) {
  writeDocument(DOCUMENT_KIND, file, { meta: bindings, workflow }, { scope: MACHINE });
}

export async function importWorkflow({ name, workflow, meta = null, replace = false }) {
  const file = workflowName(name);
  if (existsSync(path.join(WORKFLOW_DIR, file))) {
    throw new Error(`内置工作流不能覆盖：${file}`);
  }
  if (documentExists(DOCUMENT_KIND, file, MACHINE) && replace !== true) {
    throw new Error(`工作流已存在：${file}`);
  }
  if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow)) {
    if (workflow !== null && typeof workflow === "object" && Array.isArray(workflow.nodes)) {
      throw new Error("请从 ComfyUI 导出 API 格式工作流，而不是界面格式");
    }
    throw new Error("工作流内容必须是 API 格式 JSON 对象");
  }
  validateWorkflow(workflow);
  const bindings = meta !== null && typeof meta === "object" ? meta : derivedMeta(workflow);
  validateMeta(bindings, workflow);
  writeUserWorkflow(file, bindings, workflow);
  return inspectDocument({ name: file, data: { meta: bindings, workflow }, updatedAt: Date.now() });
}

export async function copyWorkflow(name) {
  const source = workflowName(name);
  const body = loadWorkflow(source);
  const stem = source.slice(0, -".json".length);
  let candidate = `${stem}-copy.json`;
  let index = 2;
  while (workflowExists(candidate)) {
    candidate = `${stem}-copy-${index}.json`;
    index += 1;
  }
  writeUserWorkflow(candidate, body.meta, body.workflow);
  return inspectDocument({ name: candidate, data: { meta: body.meta, workflow: body.workflow }, updatedAt: Date.now() });
}

export async function deleteUserWorkflow(name) {
  const file = workflowName(name);
  if (!deleteDocument(DOCUMENT_KIND, file, MACHINE)) {
    throw new Error("内置工作流不能删除");
  }
  return { name: file, deleted: true };
}
