// ComfyUI Manager 模型目录：定位安装目录中的 model-list.json 并转换为条目。
//
// ComfyUI Manager 会在安装包与 user/__manager/cache 中保存模型目录；这里优先
// 使用较新的缓存。LoRA 条目交给 LoRA 管理，不在模型库中重复出现。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { findEngine, locateEngine } from "../../engines/registry.mjs";
import { findModelInRoot } from "../roots.mjs";
import { httpsUrl, insideRoot, lowerType, parseSize, relativeTarget, textOf } from "./paths.mjs";
import { TYPE_LABELS } from "./types.mjs";

const SKIPPED_TYPES = new Set(["lora", "motion lora"]);

let managerCache = null;

export function comfyHome(root) {
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  return location?.directory ?? (root === null ? null : path.dirname(root.directory));
}

export function sitePackageDirectories(home) {
  const directories = [];
  const libraryRoots = [
    path.join(home, ".venv", "lib"),
    path.join(home, ".venv", "lib64"),
    path.join(home, "venv", "lib"),
    path.join(home, "venv", "lib64"),
  ];
  for (const libraryRoot of libraryRoots) {
    if (!existsSync(libraryRoot)) {
      continue;
    }
    let entries;
    try {
      entries = readdirSync(libraryRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith("python")) {
        directories.push(path.join(libraryRoot, entry.name, "site-packages"));
      }
    }
  }
  directories.push(
    path.join(home, ".venv", "Lib", "site-packages"),
    path.join(home, "venv", "Lib", "site-packages"),
    path.join(home, "python_embeded", "Lib", "site-packages"),
    path.join(home, "Lib", "site-packages"),
  );
  return [...new Set(directories)];
}

function managerFiles(home) {
  const files = [];
  const cacheDirectory = path.join(home, "user", "__manager", "cache");
  if (existsSync(cacheDirectory)) {
    let entries;
    try {
      entries = readdirSync(cacheDirectory, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.isFile() && /model-list\.json$/i.test(entry.name)) {
        files.push(path.join(cacheDirectory, entry.name));
      }
    }
  }
  for (const packageDirectory of sitePackageDirectories(home)) {
    files.push(path.join(packageDirectory, "comfyui_manager", "model-list.json"));
  }
  files.push(
    path.join(home, "custom_nodes", "ComfyUI-Manager", "model-list.json"),
    path.join(home, "custom_nodes", "comfyui-manager", "model-list.json"),
  );
  return [...new Set(files)].filter((file) => existsSync(file));
}

export function readManagerSource(home) {
  const candidates = [];
  for (const file of managerFiles(home)) {
    try {
      const info = statSync(file);
      if (info.isFile() && info.size > 0) {
        candidates.push({ file, size: info.size, mtimeMs: info.mtimeMs });
      }
    } catch {
      // 目录文件在这期间消失时继续尝试其他候选。
    }
  }
  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);
  let signature = "";
  if (candidates.length > 0) {
    signature = candidates.map((item) => `${item.file}:${item.size}:${item.mtimeMs}`).join("|");
    if (managerCache !== null && managerCache.signature === signature) {
      return managerCache.source;
    }
  }
  for (const candidate of candidates) {
    let payload;
    try {
      payload = JSON.parse(readFileSync(candidate.file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    const models = Array.isArray(payload) ? payload : payload?.models;
    if (!Array.isArray(models)) {
      continue;
    }
    const source = {
      models,
      updatedAt: candidate.mtimeMs,
      file: candidate.file,
    };
    managerCache = { signature, source };
    return source;
  }
  if (managerCache !== null) {
    managerCache = null;
  }
  return null;
}

// 把 Manager 目录转换成模型库条目；无法识别的类型与路径计数后跳过。
export function managerEntries(root, source) {
  const skipped = { lora: 0, snapshot: 0, unsupported: 0, path: 0 };
  const entries = [];
  const seen = new Set();
  if (source === null) {
    return { entries, skipped };
  }
  for (const item of source.models) {
    if (item === null || typeof item !== "object") {
      skipped.unsupported += 1;
      continue;
    }
    const type = lowerType(item.type);
    if (SKIPPED_TYPES.has(type)) {
      skipped.lora += 1;
      continue;
    }
    const filename = textOf(item.filename, 500);
    if (filename === "<huggingface>") {
      skipped.snapshot += 1;
      continue;
    }
    const url = httpsUrl(item.url);
    if (url === null) {
      skipped.unsupported += 1;
      continue;
    }
    const relative = relativeTarget(item.save_path, type, filename);
    if (relative === null) {
      skipped.path += 1;
      continue;
    }
    const key = `${relative}\u0000${url}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const found = findModelInRoot(root, relative);
    const name = textOf(item.name, 300) || path.posix.basename(relative);
    const reference = httpsUrl(item.reference);
    const bytes = parseSize(item.size);
    entries.push({
      id: createHash("sha256").update(key).digest("hex").slice(0, 16),
      name,
      type,
      typeLabel: TYPE_LABELS.get(type) ?? (textOf(item.type, 80) || "其他模型"),
      base: textOf(item.base, 160),
      savePath: textOf(item.save_path, 300),
      relative,
      filename: path.posix.basename(relative),
      description: textOf(item.description, 2000),
      size: textOf(item.size, 40),
      bytes,
      url,
      reference: reference ?? "",
      installed: found !== null,
      installedPath: found?.file ?? "",
      installedLabel: found?.label ?? "",
      deletable: found !== null && insideRoot(root.directory, found.file),
      origin: "manager",
      originLabel: "ComfyUI Manager",
      templates: [],
      task: null,
    });
  }
  return { entries, skipped };
}
