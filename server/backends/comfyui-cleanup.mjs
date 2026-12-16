// ComfyUI 临时输出清理：节点执行远端作业时删除生成的图片文件与历史记录。
//
// 只删除本作业返回的文件；路径必须位于 ComfyUI 的输出或临时目录内。

import { readdirSync, rmdirSync, rmSync } from "node:fs";
import path from "node:path";

const CLEANABLE_TYPES = new Map([
  ["input", "input"],
  ["output", "output"],
  ["temp", "temp"],
]);

function outputPath(home, image) {
  const type = CLEANABLE_TYPES.get(image.type ?? "output");
  if (type === undefined) {
    return null;
  }
  const base = path.resolve(home, type);
  const file = path.resolve(base, image.subfolder ?? "", image.filename ?? "");
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) {
    return null;
  }
  return { base, file };
}

function pruneEmpty(base, directory) {
  let current = directory;
  while (current !== base && current.startsWith(`${base}${path.sep}`)) {
    try {
      if (readdirSync(current).length > 0) {
        return;
      }
      rmdirSync(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

export function cleanupComfyFiles(home, images) {
  if (typeof home !== "string" || home === "") {
    return 0;
  }
  let removed = 0;
  for (const image of images) {
    const target = outputPath(home, image);
    if (target === null) {
      continue;
    }
    try {
      rmSync(target.file, { force: true });
      removed += 1;
      pruneEmpty(target.base, path.dirname(target.file));
    } catch {
      // 作业结果已经取回；清理失败只影响节点残留，不丢弃结果。
    }
  }
  return removed;
}

export async function deleteComfyHistory(baseUrl, promptId) {
  if (typeof promptId !== "string" || promptId === "") {
    return;
  }
  try {
    await fetch(`${baseUrl}/history/${encodeURIComponent(promptId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // 历史记录删除失败不覆盖生成结果。
  }
}
