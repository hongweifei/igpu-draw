// 把 iGPU Draw 下载的 LoRA 注册进 VigenFlow 当前模型的 loras.jsonc。
//
// VigenFlow 每次读取 /v1/models 时会重新读取清单并检查文件是否存在，
// 因此写入清单后不需要重启服务。清单是带注释的 JSONC，这里只做文本插入，
// 保留原有注释与条目；写入使用临时文件替换，避免服务读到半个文件。
// 同版本条目存在但权重缺失时，注册会把条目的文件路径更新到本次下载的文件。

import { existsSync, statSync } from "node:fs";
import { readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { engineHome } from "../engines/registry.mjs";
import { LORA_DIR } from "../core/paths.mjs";
import { weightsDirectory } from "./vigenflow.mjs";

function manifestPath(model) {
  const home = engineHome("vigenflow");
  const directory = weightsDirectory(model);
  return path.join(home, "server_running", "exe_models", directory, "loras.jsonc");
}

const SIDECAR_SUFFIX = ".igpu-draw.json";

// Civitai 版本标识；清单里的 source 通常带 ?modelVersionId=。
function sourceVersionId(source) {
  if (typeof source !== "string" || source === "") {
    return null;
  }
  try {
    const value = new URL(source).searchParams.get("modelVersionId");
    return value !== null && /^\d+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function objectField(text, key) {
  const pattern = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`);
  const match = pattern.exec(text);
  if (match === null) {
    return "";
  }
  try {
    return String(JSON.parse(match[1]));
  } catch {
    return "";
  }
}

function manifestFile(manifest, file) {
  const value = String(file ?? "");
  if (value === "") {
    return null;
  }
  return path.isAbsolute(value) ? value : path.resolve(path.dirname(manifest), value);
}

function fileExists(manifest, file) {
  const target = manifestFile(manifest, file);
  if (target === null) {
    return false;
  }
  try {
    const info = statSync(target);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

function manifestEntries(text, manifest) {
  const array = findLorasArray(text);
  if (array === null) {
    return { array: null, entries: [] };
  }
  const entries = topLevelObjects(array.body).map((object) => {
    const block = array.body.slice(object.start, object.end);
    const file = objectField(block, "file");
    const source = objectField(block, "source");
    return {
      start: object.start,
      end: object.end,
      file,
      source,
      enabled: /"enabled"\s*:\s*true/.test(block),
      version: sourceVersionId(source),
      exists: fileExists(manifest, file),
    };
  });
  return { array, entries };
}

// 清单里文件尚未落盘的 LoRA。下载按钮对启用与未启用的条目都生效；
// 生成流程只关心默认启用的条目。
export async function missingLoras(model) {
  if (typeof model !== "string" || model === "") {
    return [];
  }
  let manifest;
  try {
    manifest = manifestPath(model);
  } catch {
    return [];
  }
  if (!existsSync(manifest)) {
    return [];
  }
  const text = await readFile(manifest, "utf8");
  return manifestEntries(text, manifest).entries
    .filter((entry) => !entry.exists && /^https?:\/\//i.test(entry.source))
    .map((entry) => ({
      file: entry.file,
      source: entry.source,
      target: manifestFile(manifest, entry.file),
      enabled: entry.enabled,
    }))
    .filter((entry) => entry.target !== null);
}

// 默认启用但文件尚未落盘的 LoRA。生成时关闭这些默认 LoRA，
// 避免 VigenFlow 在请求内部下载失败后直接中断整次生成。
export async function missingDefaultLoras(model) {
  return (await missingLoras(model)).filter((entry) => entry.enabled);
}

export async function hasMissingDefaultLoras(model) {
  return (await missingDefaultLoras(model)).length > 0;
}

// 当前模型清单里出现的 Civitai 版本，以及条目指向的文件是否存在。
export async function managedVersions(model) {
  if (typeof model !== "string" || model === "") {
    return new Map();
  }
  let manifest;
  try {
    manifest = manifestPath(model);
  } catch {
    return new Map();
  }
  if (!existsSync(manifest)) {
    return new Map();
  }
  let text;
  try {
    text = await readFile(manifest, "utf8");
  } catch {
    return new Map();
  }
  const versions = new Map();
  for (const entry of manifestEntries(text, manifest).entries) {
    if (entry.version === null) {
      continue;
    }
    const current = versions.get(entry.version);
    if (current === undefined || (entry.exists && !current.exists)) {
      versions.set(entry.version, { exists: entry.exists, file: entry.file });
    }
  }
  return versions;
}

function findLorasArray(text) {
  const key = /"loras"\s*:\s*\[/.exec(text);
  if (key === null) {
    return null;
  }
  const start = key.index + key[0].lastIndexOf("[");
  let depth = 1;
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      quote = true;
      continue;
    }
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        return { start, end: index, body: text.slice(start + 1, index) };
      }
    }
  }
  throw new Error("VigenFlow 的 loras.jsonc 中 LoRA 数组没有闭合");
}

function hasEntries(body) {
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    const next = body[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      return true;
    }
    if (char === "{") {
      return true;
    }
  }
  return false;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function entryText(name, file, trigger, source, license) {
  const fields = [
    ["name", name],
    ["file", file.replace(/\\/g, "/")],
    ["scale", 1.0],
    ["trigger", trigger],
    ["source", source],
    ["license", license],
    ["enabled", false],
  ];
  const body = fields
    .map(([key, value]) => `            ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(",\n");
  return `\n        {\n${body}\n        }`;
}

function replaceFileField(text, file) {
  const pattern = /"file"\s*:\s*("(?:[^"\\]|\\.)*")/;
  if (!pattern.test(text)) {
    return text;
  }
  return text.replace(pattern, `"file": ${JSON.stringify(file)}`);
}

async function writeManifest(manifest, text) {
  const temporary = `${manifest}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, text, "utf8");
  try {
    await rename(temporary, manifest);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function registerNow({ model, file, name, trigger, source, license }) {
  if (!existsSync(file)) {
    throw new Error("LoRA 文件不存在，无法注册到 VigenFlow");
  }
  const manifest = manifestPath(model);
  if (!existsSync(manifest)) {
    return { registered: false, reason: "没有找到当前模型的 loras.jsonc" };
  }
  const text = await readFile(manifest, "utf8");
  const cleanName = String(name ?? "").trim() || path.basename(file, ".safetensors") || "igpu-draw-lora";
  const cleanTrigger = String(trigger ?? "");
  const cleanSource = String(source ?? "");
  const cleanLicense = String(license ?? "");
  const registeredFile = file.replace(/\\/g, "/");
  const sourceVersion = sourceVersionId(cleanSource);
  const parsed = manifestEntries(text, manifest);
  if (sourceVersion !== null) {
    const matches = parsed.entries.filter((entry) => entry.version === sourceVersion);
    if (matches.some((entry) => entry.exists)) {
      return { registered: true, existing: true, manifest };
    }
    const target = matches.find((entry) => entry.file !== "");
    if (target !== undefined && parsed.array !== null) {
      const block = parsed.array.body.slice(target.start, target.end);
      const updated = replaceFileField(block, registeredFile);
      if (updated !== block) {
        const body =
          parsed.array.body.slice(0, target.start) +
          updated +
          parsed.array.body.slice(target.end);
        const next =
          text.slice(0, parsed.array.start + 1) +
          body +
          text.slice(parsed.array.end);
        await writeManifest(manifest, next);
        return { registered: true, updated: true, manifest };
      }
    }
  }
  const filePattern = new RegExp(`"file"\\s*:\\s*${escapeRegex(JSON.stringify(registeredFile))}`);
  if (filePattern.test(text)) {
    return { registered: true, existing: true, manifest };
  }

  let unique = cleanName.slice(0, 80);
  let suffix = 2;
  while (new RegExp(`"name"\\s*:\\s*${escapeRegex(JSON.stringify(unique))}`).test(text)) {
    unique = `${cleanName.slice(0, 72)} ${suffix}`;
    suffix += 1;
  }

  const array = findLorasArray(text);
  if (array === null) {
    throw new Error("VigenFlow 的 loras.jsonc 中没有 loras 数组");
  }
  const separator = hasEntries(array.body) ? "," : "";
  const next =
    text.slice(0, array.end) +
    `${separator}${entryText(unique, file, cleanTrigger, cleanSource, cleanLicense)}\n    ` +
    text.slice(array.end);
  await writeManifest(manifest, next);
  return { registered: true, manifest, name: unique };
}

let writeChain = Promise.resolve();

// 串行写入，避免两个下载同时修改清单时互相覆盖。
export function registerLora(entry) {
  const operation = writeChain.then(() => registerNow(entry));
  writeChain = operation.catch(() => {});
  return operation;
}

function topLevelObjects(body) {
  const objects = [];
  let start = -1;
  let depth = 0;
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    const next = body[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      quote = true;
      continue;
    }
    if (char === "{") {
      if (depth === 0) {
        start = index;
      }
      depth += 1;
      continue;
    }
    if (char === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        objects.push({ start, end: index + 1 });
        start = -1;
      }
    }
  }
  return objects;
}

function normalizeFile(value) {
  const normalized = value.replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function objectFile(text) {
  const value = objectField(text, "file");
  return value === "" ? "" : normalizeFile(value);
}

function removeObject(body, object) {
  let start = object.start;
  let end = object.end;
  let before = start - 1;
  while (before >= 0 && /\s/.test(body[before])) {
    before -= 1;
  }
  if (body[before] === ",") {
    start = before;
  } else {
    let after = end;
    while (after < body.length && /\s/.test(body[after])) {
      after += 1;
    }
    if (body[after] === ",") {
      end = after + 1;
    }
  }
  return body.slice(0, start) + body.slice(end);
}

async function unregisterNow({ model, file }) {
  const manifest = manifestPath(model);
  if (!existsSync(manifest)) {
    return false;
  }
  const text = await readFile(manifest, "utf8");
  const array = findLorasArray(text);
  if (array === null) {
    return false;
  }
  const wanted = normalizeFile(String(file ?? ""));
  if (wanted === "") {
    return false;
  }
  const matches = topLevelObjects(array.body)
    .filter((object) => objectFile(array.body.slice(object.start, object.end)) === wanted)
    .sort((left, right) => right.start - left.start);
  if (matches.length === 0) {
    return false;
  }
  let body = array.body;
  for (const object of matches) {
    body = removeObject(body, object);
  }
  const next = `${text.slice(0, array.start + 1)}${body}${text.slice(array.end)}`;
  await writeManifest(manifest, next);
  return true;
}

// 删除某个模型清单里指向指定文件的条目；文件不存在或没有匹配时返回 false。
export function unregisterLora(entry) {
  const operation = writeChain.then(() => unregisterNow(entry));
  writeChain = operation.catch(() => {});
  return operation;
}

async function listSidecars(directory) {
  const sidecars = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return sidecars;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      sidecars.push(...(await listSidecars(full)));
    } else if (entry.isFile() && entry.name.endsWith(SIDECAR_SUFFIX)) {
      sidecars.push(full);
    }
  }
  return sidecars;
}

// 引擎重装会替换运行时目录，iGPU Draw 自己注册的条目需要从 LoRA sidecar 恢复。
export async function restoreVigenflowLoras() {
  if (!existsSync(engineHome("vigenflow"))) {
    return;
  }
  for (const sidecar of await listSidecars(LORA_DIR)) {
    let metadata;
    try {
      metadata = JSON.parse(await readFile(sidecar, "utf8"));
    } catch {
      continue;
    }
    const models = Array.isArray(metadata.vigenflowModels)
      ? [...new Set(metadata.vigenflowModels.filter((model) => typeof model === "string" && model !== ""))]
      : [];
    if (models.length === 0) {
      continue;
    }
    const target = sidecar.slice(0, -SIDECAR_SUFFIX.length);
    if (!existsSync(target)) {
      continue;
    }
    for (const model of models) {
      try {
        await registerLora({
          model,
          file: target,
          name: path.basename(target, ".safetensors"),
          trigger: metadata.trigger ?? "",
          source: metadata.versionPageUrl ?? metadata.pageUrl ?? "",
          license: metadata.licenseText ?? "",
        });
      } catch (error) {
        console.error(`恢复 VigenFlow LoRA 注册失败：${target} / ${model}：${error.message}`);
      }
    }
  }
}