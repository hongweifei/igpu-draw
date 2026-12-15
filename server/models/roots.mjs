// 基础模型的存放位置：工作台模型目录、ComfyUI 的模型搜索路径与 OpenVINO。
//
// 工作台可以有多个模型根目录，第一项用于安装与下载，其余目录按顺序参与
// 扫描与路径解析。TheNoise 与 stable-diffusion.cpp 直接读工作台模型目录；
// ComfyUI 使用自己的 models 目录，并可能通过 extra_model_paths.yaml 增加
// 搜索路径。预设依赖按通道解析；ComfyUI 依赖会检查主目录与额外路径。

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { MODEL_DIR, MODEL_DIRS } from "../core/paths.mjs";
import { expandHome } from "../core/platform.mjs";
import { findEngine, locateEngine } from "../engines/registry.mjs";
import { openvinoModelRoot } from "./openvino/paths.mjs";

export const MODEL_EXTENSIONS = new Set([".safetensors", ".ckpt", ".pt", ".pth", ".gguf", ".bin", ".onnx", ".jit"]);

const CATEGORY_ALIASES = {
  diffusion_models: ["diffusion_models", "unet"],
  text_encoders: ["text_encoders", "clip"],
  upscale_models: ["upscale_models", "upscalers"],
};

function unquote(value) {
  const text = value.trim();
  if ((text.startsWith("'") && text.endsWith("'")) || (text.startsWith('"') && text.endsWith('"'))) {
    return text.slice(1, -1);
  }
  return text;
}

// 读取 extra_model_paths.yaml 的简单单行映射；当前 ComfyUI 配置使用这种格式。
function extraPaths(home) {
  const file = path.join(home, "extra_model_paths.yaml");
  if (!existsSync(file)) {
    return [];
  }
  let text;
  try {
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return [];
  }
  const sections = [];
  let section = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "");
    if (line.trim() === "" || line.trim().startsWith("#")) {
      continue;
    }
    const top = /^([A-Za-z0-9_-]+)\s*:\s*$/.exec(line);
    if (top !== null) {
      section = { basePath: null, entries: [] };
      sections.push(section);
      continue;
    }
    if (section === null) {
      continue;
    }
    const match = /^\s+([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(line);
    if (match === null) {
      continue;
    }
    const key = match[1];
    const value = unquote(match[2]);
    if (key === "base_path") {
      section.basePath = value;
      continue;
    }
    if (key !== "is_default" && value !== "" && value !== "|" && value !== ">") {
      section.entries.push({ category: key, value });
    }
  }

  const paths = [];
  const seen = new Set();
  for (const section of sections) {
    const baseValue = section.basePath === null ? "" : unquote(section.basePath);
    const expandedBase = expandHome(baseValue);
    const base = section.basePath === null
      ? home
      : path.isAbsolute(expandedBase)
        ? path.normalize(expandedBase)
        : path.resolve(home, expandedBase);
    for (const entry of section.entries) {
      const expanded = expandHome(entry.value);
      const directory = path.isAbsolute(expanded)
        ? path.normalize(expanded)
        : path.resolve(base, expanded);
      const key = `${entry.category}\u0000${directory}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      paths.push({ category: entry.category, directory });
    }
  }
  return paths;
}

export function modelRoots() {
  const primaryExists = existsSync(MODEL_DIR);
  const roots = [
    {
      id: "workbench",
      label: "工作台模型",
      directory: MODEL_DIR,
      directories: MODEL_DIRS,
      owner: "TheNoise / stable-diffusion.cpp",
      available: MODEL_DIRS.some((directory) => existsSync(directory)),
      primaryExists,
      extraPaths: [],
    },
  ];
  roots.push({
    id: "openvino",
    label: "OpenVINO 模型",
    directory: openvinoModelRoot(),
    owner: "OpenVINO GenAI",
    available: existsSync(openvinoModelRoot()),
    primaryExists: existsSync(openvinoModelRoot()),
    extraPaths: [],
  });
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  if (location !== null) {
    const directory = path.join(location.directory, "models");
    const primaryExists = existsSync(directory);
    const extras = extraPaths(location.directory);
    roots.push({
      id: "comfyui",
      label: "ComfyUI 模型",
      directory,
      owner: "ComfyUI",
      available: primaryExists || extras.some((item) => existsSync(item.directory)),
      primaryExists,
      extraPaths: extras,
    });
  }
  return roots;
}

export function rootById(id) {
  const root = modelRoots().find((item) => item.id === id);
  if (root === undefined) {
    throw new Error(id === "comfyui" ? "没有找到 ComfyUI 模型目录，请先安装或配置 ComfyUI" : "未知的模型目录");
  }
  return root;
}

export function rootForPreset(preset) {
  if (preset.channel === "comfyui") {
    return "comfyui";
  }
  return preset.channel === "openvino" ? "openvino" : "workbench";
}

function categoriesFor(category) {
  return CATEGORY_ALIASES[category] ?? [category];
}

// 在某个模型根目录里查找相对路径，ComfyUI 会同时检查主目录与额外路径。
export function findModelInRoot(root, relative) {
  if (root === null) {
    return null;
  }
  const parts = relative.split("/");
  const category = parts[0];
  const tail = parts.slice(1).join("/");
  const categories = categoriesFor(category);
  const candidates = [];
  const directories = root.directories ?? [root.directory];
  for (const [index, directory] of directories.entries()) {
    for (const name of categories) {
      candidates.push({
        file: path.join(directory, name, tail),
        directory: path.join(directory, name),
        label: index === 0 ? "主模型目录" : "额外模型目录",
      });
    }
  }
  for (const extra of root.extraPaths ?? []) {
    if (categories.includes(extra.category)) {
      candidates.push({
        file: path.join(extra.directory, tail),
        directory: extra.directory,
        label: "额外搜索路径",
      });
    }
  }
  for (const candidate of candidates) {
    try {
      if (statSync(candidate.file).isFile()) {
        return candidate;
      }
    } catch {
      // 继续搜索下一个候选路径。
    }
  }
  return null;
}

// 运行通道可能需要绝对文件路径；在工作台的所有模型目录中按相对路径解析。
export function modelFilePath(relative) {
  if (path.isAbsolute(relative)) {
    return relative;
  }
  const root = modelRoots().find((item) => item.id === "workbench");
  const found = findModelInRoot(root ?? null, relative);
  return found?.file ?? path.join(MODEL_DIR, relative);
}

export function safeModelPath(root, value, options = {}) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("缺少模型路径");
  }
  const normalized = value.trim().replace(/\\/g, "/");
  if (normalized.includes("\u0000")) {
    throw new Error("模型路径包含非法字符");
  }
  if (path.isAbsolute(normalized) || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error("模型路径必须位于模型目录内");
  }
  if (normalized.startsWith("loras/") && options.allowLora !== true) {
    throw new Error("LoRA 文件请在 LoRA 管理中处理");
  }
  if (!MODEL_EXTENSIONS.has(path.extname(normalized).toLowerCase())) {
    throw new Error("不支持的模型文件类型");
  }
  const target = path.resolve(root.directory, normalized);
  const relative = path.relative(root.directory, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("模型路径必须位于模型目录内");
  }
  return { relative: normalized, target };
}
