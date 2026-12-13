// LoRA 元数据：触发词、来源页面、许可与 VigenFlow 注册记录。
//
// 文件本身仍留在 LoRA 目录，元数据按绝对路径保存在 SQLite。

import path from "node:path";
import { db } from "../core/database.mjs";

function fileKey(file) {
  return path.normalize(path.resolve(file));
}

export function readLoraMetadata(file) {
  const row = db().prepare("SELECT data FROM lora_metadata WHERE path = ?").get(fileKey(file));
  if (row === undefined) {
    return null;
  }
  try {
    return JSON.parse(row.data);
  } catch {
    return null;
  }
}

export function writeLoraMetadata(file, metadata) {
  db().prepare(`
    INSERT INTO lora_metadata (path, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(fileKey(file), JSON.stringify(metadata), Date.now());
}

export function deleteLoraMetadata(file) {
  db().prepare("DELETE FROM lora_metadata WHERE path = ?").run(fileKey(file));
}

export function listLoraMetadata() {
  return db().prepare("SELECT path, data FROM lora_metadata ORDER BY path").all().map((row) => ({
    path: row.path,
    data: JSON.parse(row.data),
  }));
}
