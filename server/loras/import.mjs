// LoRA 导入：把本机文件或浏览器上传写入 LoRA 目录。
//
// 只接受 safetensors，目标路径必须位于 LoRA 目录内。校验通过后才落位，
// 导入完成后刷新资源索引并记录一条完成导入历史。

import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { copyFile, link, mkdir, rename, rm, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { ensureDiskSpace, recordCompleted } from "../downloads/index.mjs";
import { LORA_DIR } from "../core/paths.mjs";
import { expandHome } from "../core/platform.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";
import { scanLoraResources } from "../resources/index.mjs";
import { writeLoraMetadata } from "./metadata.mjs";
import { safeLoraPath } from "./manage.mjs";

async function removeEmptyParents(directory) {
  let current = directory;
  while (current.startsWith(LORA_DIR) && current !== LORA_DIR) {
    try {
      await rmdir(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

function contentLength(request) {
  const value = Number(request.headers["content-length"] ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

async function finishImport(relative, target, bytes, source) {
  const now = Date.now();
  writeLoraMetadata(target, { source, importedAt: now });
  await scanLoraResources({ force: true });
  recordCompleted({
    kind: "lora",
    subject: `lora-import:${relative}:${randomUUID()}`,
    label: `LoRA 导入 · ${path.basename(relative)}`,
    source,
    target,
    detail: relative,
    bytes,
    meta: { path: relative, import: true },
    result: { path: relative, bytes },
  });
  return { path: relative, bytes, source };
}

export async function importLoraFromPath(body = {}) {
  const { target, relative } = safeLoraPath(body.path);
  const rawSource = typeof body.source === "string" ? body.source.trim() : "";
  const source = expandHome(rawSource);
  if (source === "" || !path.isAbsolute(source)) {
    throw new Error("本机路径必须是绝对路径（支持 ~ 家目录写法）");
  }
  const resolved = path.resolve(source);
  let info;
  try {
    info = await stat(resolved);
  } catch {
    throw new Error(`找不到本机文件：${resolved}`);
  }
  if (!info.isFile()) {
    throw new Error(`本机路径不是文件：${resolved}`);
  }
  if (path.resolve(target) === resolved) {
    throw new Error("本机文件已经在目标位置");
  }
  if (existsSync(target)) {
    throw new Error(`LoRA 文件已存在：${relative}`);
  }
  validateSafetensors(resolved);
  await mkdir(path.dirname(target), { recursive: true });
  await ensureDiskSpace(path.dirname(target), info.size);
  try {
    try {
      await link(resolved, target);
    } catch {
      await copyFile(resolved, target);
    }
    validateSafetensors(target);
  } catch (error) {
    await rm(target, { force: true }).catch(() => {});
    await removeEmptyParents(path.dirname(target));
    throw error;
  }
  return finishImport(relative, target, info.size, "本机导入");
}

export async function importLoraUpload(request, query) {
  const { target, relative } = safeLoraPath(query.get("path"));
  if (existsSync(target)) {
    throw new Error(`LoRA 文件已存在：${relative}`);
  }
  const expected = contentLength(request);
  await mkdir(path.dirname(target), { recursive: true });
  await ensureDiskSpace(path.dirname(target), expected);
  const temporary = path.join(
    path.dirname(target),
    `.upload-${randomUUID()}-${path.basename(target)}.part`,
  );
  let bytes = 0;
  try {
    await pipeline(request, createWriteStream(temporary, { flags: "wx" }));
    const info = await stat(temporary);
    bytes = info.size;
    if (expected > 0 && bytes !== expected) {
      throw new Error(`上传大小不一致：期望 ${expected} 字节，实际 ${bytes} 字节`);
    }
    validateSafetensors(temporary);
    if (existsSync(target)) {
      throw new Error(`LoRA 文件已存在：${relative}`);
    }
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    await removeEmptyParents(path.dirname(target));
    throw error;
  }
  return finishImport(relative, target, bytes, "浏览器导入");
}
