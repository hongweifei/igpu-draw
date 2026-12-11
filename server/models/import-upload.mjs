// 浏览器文件导入：把选中的模型文件流式写入目标目录，校验后原子落位。
//
// 上传只在浏览器与本机服务之间传输；不把整份文件读进内存。
// 传输中断、校验失败或目标已存在时删除临时文件，磁盘上不会留下半成品。

import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { findModelInRoot, rootById, safeModelPath } from "./roots.mjs";
import { recordCompleted } from "../downloads/index.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";

const MIN_FREE_BYTES = 256 * 1024 * 1024;

async function ensureSpace(directory, bytes) {
  if (bytes <= 0) {
    return;
  }
  const info = await statfs(directory);
  const free = Number(info.bavail) * Number(info.bsize);
  if (Number.isFinite(free) && free < bytes + MIN_FREE_BYTES) {
    throw new Error(`磁盘空间不足：需要 ${(bytes / 1024 ** 3).toFixed(1)} GiB`);
  }
}

function contentLength(request) {
  const value = Number(request.headers["content-length"] ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export async function importUpload(request, query) {
  const root = rootById(String(query.get("root") ?? "workbench"));
  const { target, relative } = safeModelPath(root, String(query.get("path") ?? ""));
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  const found = findModelInRoot(root, relative);
  if (found !== null) {
    throw new Error(`模型已可通过${found.label}使用：${found.file}`);
  }
  const expected = contentLength(request);
  await mkdir(path.dirname(target), { recursive: true });
  await ensureSpace(path.dirname(target), expected);
  const temporary = path.join(
    path.dirname(target),
    `.upload-${randomUUID()}-${path.basename(target)}.part`,
  );
  try {
    await pipeline(request, createWriteStream(temporary, { flags: "wx" }));
    const info = await stat(temporary);
    if (expected > 0 && info.size !== expected) {
      throw new Error(`上传大小不一致：期望 ${expected} 字节，实际 ${info.size} 字节`);
    }
    if (path.extname(target).toLowerCase() === ".safetensors") {
      validateSafetensors(temporary);
    }
    if (existsSync(target)) {
      throw new Error(`模型文件已存在：${relative}`);
    }
    await rename(temporary, target);
    const result = { root: root.id, path: relative, bytes: info.size, source: "浏览器导入" };
    recordCompleted({
      kind: "model",
      subject: `upload:${root.id}:${relative}:${randomUUID()}`,
      label: `浏览器导入 · ${path.basename(relative)}`,
      source: "浏览器导入",
      target,
      detail: relative,
      bytes: info.size,
      meta: { root: root.id, path: relative, import: "upload" },
      result,
    });
    return result;
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
