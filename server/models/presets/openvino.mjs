// OpenVINO IR 模型目录：官方预转换模型与本地转换模型都进入同一套运行方式。
//
// OpenVINO GenAI 接收的是模型目录，而不是单个权重文件。目录里包含
// model_index.json 或顶层 OpenVINO IR XML 时视为有效模型。官方模型可以
// 在模型管理中直接下载；本地模型用 optimum-cli 转换后放入模型根目录。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "../../core/paths.mjs";
import { OPENVINO_CATALOG, openvinoCatalogByDirectory } from "./openvino-catalog.mjs";

const CACHE_MS = 1500;
let cache = null;

export function openvinoModelRoot() {
  return path.join(MODEL_DIR, "openvino");
}

function modelIndex(directory) {
  try {
    const value = JSON.parse(readFileSync(path.join(directory, "model_index.json"), "utf8"));
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function isModelDirectory(directory) {
  if (existsSync(path.join(directory, "model_index.json"))) {
    return true;
  }
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".xml"));
}

// 供下载任务在重新命名临时目录后验证模型结构。
export function isOpenvinoModelDirectory(directory) {
  return isModelDirectory(directory);
}

function signature(root) {
  try {
    return `${root}:${readdirSync(root, { withFileTypes: true }).map((entry) => `${entry.name}:${entry.isDirectory()}`).join("|")}`;
  } catch {
    return `${root}:missing`;
  }
}

function promptStyle(name) {
  return /pony|illustrious|noob|animagine|anime|hentai|cartoon/i.test(name) ? "tags" : "natural";
}

function inferSettings(name) {
  const lower = name.toLowerCase();
  const fast = /turbo|schnell|lcm|lightning|tiny|ssd/.test(lower);
  const large = /sdxl|sd3|flux|playground|juggernaut/.test(lower);
  return {
    steps: fast ? 4 : 20,
    cfgScale: fast ? 1 : 7,
    width: large ? 1024 : 512,
    height: large ? 1024 : 512,
    sizeMultiple: 8,
    maxSize: 2048,
  };
}

function labelFor(name) {
  return name.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function inferMask(directory, name) {
  const index = modelIndex(directory);
  const className = String(index?._class_name ?? index?.class_name ?? "");
  return /inpaint/i.test(className) || /inpaint/i.test(name);
}

function catalogPreset(model) {
  const bytes = Number(model.bytes) || 0;
  const mode = model.mode === "convert" ? "convert" : "download";
  const size = bytes > 0 ? ` · 源模型约 ${(bytes / 1024 ** 3).toFixed(1)} GB` : "";
  const note = mode === "convert"
    ? `从 ${model.repo} 在线转换为 OpenVINO IR · ${model.precision}${size}`
    : `OpenVINO 官方预转换 · ${model.precision}${size}`;
  return {
    id: `openvino-${model.id}`,
    label: `${model.family} ${model.precision}（OpenVINO）`,
    note,
    recipe: "openvino",
    modelId: `openvino:${model.id.replace(/-(?:fp16|int8|int4)$/i, "")}`,
    family: model.family,
    variant: model.precision,
    promptStyle: promptStyle(model.family),
    steps: model.steps,
    cfgScale: model.cfgScale,
    width: model.width,
    height: model.height,
    sizeMultiple: 8,
    maxSize: 2048,
    channel: "openvino",
    siteBaseModels: [],
    config: {
      model: model.directory,
      catalogId: model.id,
      repo: model.repo,
      mode,
      bytes,
      precision: model.precision,
      weightFormat: model.weightFormat ?? "",
      convertTask: model.task ?? "stable-diffusion",
      kind: model.mask ? "inpaint" : "text",
      mask: model.mask === true,
      referenceLimit: 1,
    },
  };
}

function installedPreset(directory, name) {
  const settings = inferSettings(name);
  const mask = inferMask(directory, name);
  const label = labelFor(name);
  return {
    id: `openvino-${createHash("sha1").update(name).digest("hex").slice(0, 12)}`,
    label: `${label}（OpenVINO）`,
    note: `本地 OpenVINO IR 模型：openvino/${name}`,
    recipe: "openvino",
    modelId: `openvino:${createHash("sha1").update(name).digest("hex").slice(0, 12)}`,
    family: label,
    variant: /(?:fp16|int8|int4)/i.exec(name)?.[0]?.toUpperCase() ?? "",
    promptStyle: promptStyle(name),
    steps: settings.steps,
    cfgScale: settings.cfgScale,
    width: settings.width,
    height: settings.height,
    sizeMultiple: settings.sizeMultiple,
    maxSize: settings.maxSize,
    channel: "openvino",
    siteBaseModels: [],
    config: {
      model: name,
      kind: mask ? "inpaint" : "text",
      mask,
      referenceLimit: 1,
    },
  };
}

export function openvinoPresets() {
  const root = openvinoModelRoot();
  const current = signature(root);
  if (cache !== null && cache.signature === current && Date.now() - cache.at < CACHE_MS) {
    return cache.value;
  }
  let entries = [];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const installed = new Map();
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    const directory = path.join(root, entry.name);
    if (isModelDirectory(directory)) {
      installed.set(entry.name, installedPreset(directory, entry.name));
    }
  }

  const presets = OPENVINO_CATALOG.map((model) => {
    const preset = catalogPreset(model);
    const existing = installed.get(model.directory);
    if (existing !== undefined) {
      installed.delete(model.directory);
    }
    return preset;
  });
  for (const preset of installed.values()) {
    presets.push(preset);
  }
  presets.sort((left, right) => left.label.localeCompare(right.label));
  cache = { signature: current, at: Date.now(), value: presets };
  return presets;
}

export function invalidateOpenvinoCache() {
  cache = null;
}

export function openvinoModelReady(relative) {
  if (typeof relative !== "string" || relative === "" || relative.includes("..") || path.isAbsolute(relative)) {
    return false;
  }
  return isModelDirectory(path.join(openvinoModelRoot(), relative));
}

export function openvinoModelPath(relative) {
  if (typeof relative !== "string" || relative === "" || relative.includes("..") || path.isAbsolute(relative)) {
    throw new Error("OpenVINO 模型路径不合法");
  }
  return path.join(openvinoModelRoot(), relative);
}
