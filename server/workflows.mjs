// ComfyUI 工作流库：内置工作流与用户导入的 API 工作流。
//
// 用户导入 ComfyUI 的 API 格式工作流时，常见节点可以自动生成变量绑定；
// 已带 meta 的工作流按原绑定保存。界面工作流格式（nodes/links）不在此处解析。

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { USER_WORKFLOW_DIR, WORKFLOW_DIR } from "./paths.mjs";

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
  return existsSync(path.join(WORKFLOW_DIR, file)) || existsSync(path.join(USER_WORKFLOW_DIR, file));
}

export function listWorkflows() {
  const items = new Map();
  for (const [directory, source] of [[WORKFLOW_DIR, "builtin"], [USER_WORKFLOW_DIR, "user"]]) {
    let names;
    try {
      names = readdirSync(directory).filter((name) => name.endsWith(".json")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (!items.has(name)) {
        items.set(name, { name, source });
      }
    }
  }
  return [...items.values()];
}

export function listWorkflowNames() {
  return listWorkflows().map((item) => item.name);
}

export function loadWorkflow(name) {
  const file = workflowName(name);
  const builtin = path.join(WORKFLOW_DIR, file);
  const user = path.join(USER_WORKFLOW_DIR, file);
  const target = existsSync(builtin) ? builtin : existsSync(user) ? user : null;
  if (target === null) {
    throw new Error(`工作流不存在：${file}`);
  }
  const raw = readJson(target);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || typeof raw.workflow !== "object" || raw.workflow === null) {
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

function derivedMeta(workflow) {
  const sampler = findNode(workflow, (node) => node.class_type === "KSampler" || node.class_type === "KSamplerAdvanced");
  if (sampler === null) {
    throw new Error("无法识别 KSampler 节点，请使用带 meta 的工作流或在 ComfyUI 中导出 API 格式");
  }
  const [samplerId, samplerNode] = sampler;
  const positive = sourceId(samplerNode.inputs.positive);
  const negative = sourceId(samplerNode.inputs.negative);
  if (positive === null) {
    throw new Error("无法识别正向提示词节点");
  }
  const meta = {
    positive,
    inputs: {},
  };
  if (negative !== null) {
    meta.negative = negative;
  }
  const prefix = findNode(workflow, (node) => node.class_type === "SaveImage" && typeof node.inputs.images !== "undefined");
  if (prefix !== null) {
    meta.prefix = prefix[0];
  }
  const image = findNode(workflow, (node) => node.class_type === "LoadImage");
  const mappings = [
    ["cfgScale", samplerNode.inputs.cfg],
    ["seed", samplerNode.inputs.seed ?? samplerNode.inputs.noise_seed],
    ["steps", samplerNode.inputs.steps],
    ["denoise", image === null ? undefined : samplerNode.inputs.denoise],
  ];
  for (const [name, present] of mappings) {
    if (present !== undefined && present !== null) {
      const key = name === "seed" && samplerNode.inputs.noise_seed !== undefined ? "noise_seed" : name === "seed" ? "seed" : name === "cfgScale" ? "cfg" : name;
      meta.inputs[name] = [samplerId, key];
    }
  }
  const latentId = sourceId(samplerNode.inputs.latent_image);
  const latent = latentId === null ? null : workflow[latentId];
  if (latent !== undefined && latent !== null) {
    if (latent.inputs?.width !== undefined) {
      meta.inputs.width = [latentId, "width"];
    }
    if (latent.inputs?.height !== undefined) {
      meta.inputs.height = [latentId, "height"];
    }
    if (latent.inputs?.batch_size !== undefined) {
      meta.inputs.batchSize = [latentId, "batch_size"];
    }
  }
  const checkpoint = findNode(workflow, (node) => node.class_type === "CheckpointLoaderSimple");
  if (checkpoint !== null) {
    meta.checkpoint = [checkpoint[0], "ckpt_name"];
  }
  const unet = findNode(workflow, (node) => node.class_type === "UNETLoader" || node.class_type === "UnetLoaderGGUF");
  if (unet !== null) {
    meta.unet = [unet[0], "unet_name"];
  }
  const clip = findNode(workflow, (node) => node.class_type === "CLIPLoader");
  if (clip !== null) {
    meta.clip = [clip[0], "clip_name"];
  }
  const vae = findNode(workflow, (node) => node.class_type === "VAELoader");
  if (vae !== null) {
    meta.vae = [vae[0], "vae_name"];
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

function validateMeta(meta) {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
    throw new Error("工作流 meta 格式不正确");
  }
  if (typeof meta.positive !== "string" || meta.positive === "") {
    throw new Error("工作流缺少正向提示词绑定");
  }
  const targets = [];
  for (const [name, target] of Object.entries(meta.inputs ?? {})) {
    if (!Array.isArray(target)) {
      throw new Error(`变量 ${name} 的绑定格式不正确`);
    }
    targets.push(target);
  }
  for (const target of targets) {
    const list = Array.isArray(target[0]) ? target : [target];
    for (const item of list) {
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || typeof item[1] !== "string") {
        throw new Error("工作流变量绑定格式不正确");
      }
    }
  }
}

export async function importWorkflow({ name, workflow, meta = null }) {
  const file = workflowName(name);
  if (existsSync(path.join(WORKFLOW_DIR, file)) || existsSync(path.join(USER_WORKFLOW_DIR, file))) {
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
  validateMeta(bindings);
  await mkdir(USER_WORKFLOW_DIR, { recursive: true });
  const target = path.join(USER_WORKFLOW_DIR, file);
  const temporary = `${target}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ meta: bindings, workflow }, null, 2)}\n`, "utf8");
  await rename(temporary, target);
  return { name: file, source: "user" };
}

export async function deleteUserWorkflow(name) {
  const file = workflowName(name);
  const target = path.join(USER_WORKFLOW_DIR, file);
  if (!existsSync(target)) {
    throw new Error("内置工作流不能删除");
  }
  await rm(target);
  return { name: file, deleted: true };
}
