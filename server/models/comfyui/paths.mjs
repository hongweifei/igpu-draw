// ComfyUI 模型路径规则：把目录条目转换为 ComfyUI 模型搜索路径下的相对路径。

import { existsSync } from "node:fs";
import path from "node:path";
import { cleanText } from "../../core/util.mjs";
import { engineHome, findEngine, locateEngine } from "../../engines/registry.mjs";
import { MODEL_EXTENSIONS, TYPE_DIRECTORIES } from "./types.mjs";

export function lowerType(value) {
  return cleanText(value, 80).toLowerCase();
}

export function parseSize(value) {
  const match = /^\s*([\d.]+)\s*(B|KB|MB|GB|TB)\s*$/i.exec(cleanText(value, 40));
  if (match === null) {
    return 0;
  }
  const powers = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  return Math.round(Number(match[1]) * powers[match[2].toUpperCase()]);
}

export function httpsUrl(value) {
  const text = cleanText(value, 4000);
  if (text === "") {
    return null;
  }
  try {
    const parsed = new URL(text);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function directoryOf(value) {
  const text = cleanText(value, 500).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (text === "") {
    return null;
  }
  if (text.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  if (text.startsWith("custom_nodes")) {
    return null;
  }
  return text;
}

export function relativeTarget(savePath, type, filename) {
  const rawName = cleanText(filename, 500).replace(/\\/g, "/");
  const name = path.posix.basename(rawName);
  if (name === "" || name.startsWith(".") || name.includes(":")) {
    return null;
  }
  const extension = path.extname(name).toLowerCase();
  if (!MODEL_EXTENSIONS.has(extension)) {
    return null;
  }
  const rawDirectory = cleanText(savePath, 500).replace(/\\/g, "/");
  const directory = rawDirectory === "" || rawDirectory.toLowerCase() === "default"
    ? TYPE_DIRECTORIES.get(type) ?? null
    : directoryOf(rawDirectory);
  if (directory === null) {
    return null;
  }
  return path.posix.join(directory, name);
}

export function templateRelative(directory, name) {
  const targetDirectory = directoryOf(directory);
  const cleanName = cleanText(name, 500).replace(/\\/g, "/").replace(/^\/+/, "");
  if (targetDirectory === null || cleanName === "") {
    return null;
  }
  if (cleanName.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  if (!MODEL_EXTENSIONS.has(path.extname(cleanName).toLowerCase())) {
    return null;
  }
  return path.posix.join(targetDirectory, cleanName);
}

export function insideRoot(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function installedComfyuiHome() {
  const home = engineHome("comfyui");
  return home !== "" && existsSync(home) ? home : "";
}

export function comfyuiHomeForRoot(root) {
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  return location?.directory ?? (root === null ? null : path.dirname(root.directory));
}

export function checkpointDirectories(root) {
  const directories = [path.join(root.directory, "checkpoints")];
  for (const extra of root.extraPaths ?? []) {
    if (extra.category === "checkpoints") {
      directories.push(extra.directory);
    }
  }
  return [...new Set(directories)];
}
