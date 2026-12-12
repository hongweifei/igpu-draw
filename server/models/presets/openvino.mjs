// OpenVINO IR 模型目录：每个子目录就是一条可运行的生成方式。
//
// OpenVINO GenAI 接收的是转换后的模型目录，而不是单个 safetensors 文件。
// 目录里包含 model_index.json 或顶层 OpenVINO IR XML 时视为有效模型。
// 模型转换由 optimum-cli 完成，工作台只负责发现、装载与生成。

import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "../../core/paths.mjs";

const CACHE_MS = 1500;
let cache = null;

export function openvinoModelRoot() {
  return path.join(MODEL_DIR, "openvino");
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
  const large = /sdxl|sd3|flux|playground/.test(lower);
  return {
    steps: fast ? 4 : 20,
    cfgScale: fast ? 1 : 7,
    width: large ? 1024 : 512,
    height: large ? 1024 : 512,
    sizeMultiple: large ? 16 : 8,
    maxSize: 2048,
  };
}

function labelFor(name) {
  return name.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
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
  const presets = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => {
      const directory = path.join(root, entry.name);
      if (!isModelDirectory(directory)) {
        return null;
      }
      const settings = inferSettings(entry.name);
      const label = labelFor(entry.name);
      return {
        id: `openvino-${createHash("sha1").update(entry.name).digest("hex").slice(0, 12)}`,
        label: `${label}（OpenVINO）`,
        note: `OpenVINO IR 模型：openvino/${entry.name}`,
        recipe: "openvino",
        modelId: `openvino:${entry.name}`,
        family: label,
        promptStyle: promptStyle(entry.name),
        steps: settings.steps,
        cfgScale: settings.cfgScale,
        width: settings.width,
        height: settings.height,
        sizeMultiple: settings.sizeMultiple,
        maxSize: settings.maxSize,
        channel: "openvino",
        siteBaseModels: [],
        config: {
          model: entry.name,
          referenceLimit: 1,
        },
      };
    })
    .filter((preset) => preset !== null)
    .sort((left, right) => left.label.localeCompare(right.label));
  cache = { signature: current, at: Date.now(), value: presets };
  return presets;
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
