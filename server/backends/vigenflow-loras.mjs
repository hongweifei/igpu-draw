// 把 iGPU Draw 下载的 LoRA 注册进 VigenFlow 当前模型的 loras.jsonc。
//
// VigenFlow 每次读取 /v1/models 时会重新读取清单并检查文件是否存在，
// 因此写入清单后不需要重启服务。JSONC 文本操作在 vigenflow-manifest.mjs；
// 这里只处理注册、注销与重启恢复的业务语义。同版本条目存在但权重缺失时，
// 注册会把条目的文件路径更新到本次下载的文件。

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { engineHome } from "../engines/registry.mjs";
import { listLoraMetadata } from "../loras/metadata.mjs";
import {
  entryText,
  escapeRegex,
  findLorasArray,
  hasEntries,
  manifestEntries,
  manifestFile,
  manifestPath,
  normalizeFile,
  objectFile,
  removeObject,
  replaceFileField,
  sourceVersionId,
  topLevelObjects,
  writeManifest,
} from "./vigenflow-manifest.mjs";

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
async function missingDefaultLoras(model) {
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

// 引擎重装会替换运行时目录，iGPU Draw 自己注册的条目需要从数据库恢复。
export async function restoreVigenflowLoras() {
  if (!existsSync(engineHome("vigenflow"))) {
    return;
  }
  for (const item of listLoraMetadata()) {
    const metadata = item.data;
    const models = Array.isArray(metadata.vigenflowModels)
      ? [...new Set(metadata.vigenflowModels.filter((model) => typeof model === "string" && model !== ""))]
      : [];
    if (models.length === 0) {
      continue;
    }
    const target = item.path;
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
