// ComfyUI 检查点自动发现：把已安装的 U-Net 检查点直接变成运行方式。
//
// 这里发现 ComfyUI 检查点目录中的文件，包括 SDXL、Pony、Illustrious、
// NoobAI 与常见融合模型。检查点文件名、目录与通用工作流足以构建运行方式；
// base 模型只用于 LoRA 兼容筛选。目录中的检查点是否保留由用户决定。

import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { modelRoots } from "./roots.mjs";

const EXTENSIONS = new Set([".safetensors", ".ckpt", ".pt", ".pth"]);
const CACHE_MS = 1500;
let cache = null;

function checkpointDirectories() {
  const root = modelRoots().find((item) => item.id === "comfyui");
  if (root === undefined) {
    return [];
  }
  const directories = [path.join(root.directory, "checkpoints")];
  for (const extra of root.extraPaths ?? []) {
    if (extra.category === "checkpoints") {
      directories.push(extra.directory);
    }
  }
  return [...new Set(directories)];
}

function directorySignature(directories) {
  return directories.map((directory) => {
    try {
      return `${directory}:${statSync(directory).mtimeMs}`;
    } catch {
      return `${directory}:0`;
    }
  }).join("|");
}

function collect(directory, prefix, files) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collect(full, relative, files);
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      if (!files.has(relative)) {
        files.set(relative, full);
      }
    }
  }
}

function labelFor(loader, duplicate) {
  const stem = path.basename(loader, path.extname(loader));
  return duplicate ? loader.slice(0, loader.length - path.extname(loader).length).replace(/\//g, " / ") : stem;
}

function promptStyle(label) {
  return /(pony|illustrious|noob|animagine|anime|hentai|cartoon)/i.test(label) ? "tags" : "natural";
}

function baseModels(label) {
  const lower = label.toLowerCase();
  if (lower.includes("flux")) {
    return ["Flux.1"];
  }
  if (lower.includes("sd3") || lower.includes("stable diffusion 3")) {
    return ["SD3.5"];
  }
  if (lower.includes("sd15") || lower.includes("sd1.5") || lower.includes("v1-5")) {
    return ["SD1.5"];
  }
  if (lower.includes("pony")) {
    return ["Pony"];
  }
  if (lower.includes("noob")) {
    return ["NoobAI", "Illustrious"];
  }
  if (lower.includes("illustrious")) {
    return ["Illustrious"];
  }
  return ["SDXL 1.0"];
}

function checkpointSettings(label) {
  const lower = label.toLowerCase();
  if (lower.includes("flux")) {
    return { steps: 4, cfgScale: 1, width: 1024, height: 1024, sizeMultiple: 16, maxSize: 2048 };
  }
  if (lower.includes("sd3") || lower.includes("stable diffusion 3")) {
    return { steps: 28, cfgScale: 4.5, width: 1024, height: 1024, sizeMultiple: 16, maxSize: 2048 };
  }
  if (lower.includes("sd15") || lower.includes("sd1.5") || lower.includes("v1-5")) {
    return { steps: 20, cfgScale: 7, width: 512, height: 512, sizeMultiple: 64, maxSize: 1024 };
  }
  return { steps: 28, cfgScale: 7, width: 1024, height: 1024, sizeMultiple: 64, maxSize: 2048 };
}

export function installedCheckpointPresets() {
  const directories = checkpointDirectories();
  if (directories.length === 0) {
    return [];
  }
  const signature = directorySignature(directories);
  if (cache !== null && cache.signature === signature && Date.now() - cache.at < CACHE_MS) {
    return cache.value;
  }
  const files = new Map();
  for (const directory of directories) {
    collect(directory, "", files);
  }
  const loaderStems = new Map();
  for (const loader of files.keys()) {
    const stem = path.basename(loader, path.extname(loader));
    loaderStems.set(stem, (loaderStems.get(stem) ?? 0) + 1);
  }
  const presets = [];
  for (const loader of [...files.keys()].sort((left, right) => left.localeCompare(right))) {
    const stem = path.basename(loader, path.extname(loader));
    const label = labelFor(loader, loaderStems.get(stem) > 1);
    const id = `comfy-checkpoint-${createHash("sha1").update(loader).digest("hex").slice(0, 12)}`;
    const settings = checkpointSettings(label);
    presets.push({
      id,
      label: `${label}（ComfyUI）`,
      note: `ComfyUI 检查点：checkpoints/${loader}`,
      recipe: "comfyui-checkpoint",
      modelId: id,
      family: label,
      promptStyle: promptStyle(label),
      ...settings,
      channel: "comfyui",
      siteBaseModels: baseModels(label),
      config: {
        checkpoint: loader,
        textToImage: "checkpoint-text-to-image.json",
        referenceEdit: "checkpoint-image-to-image.json",
        inpaint: "checkpoint-inpaint.json",
      },
    });
  }
  cache = { signature, at: Date.now(), value: presets };
  return presets;
}
