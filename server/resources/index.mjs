// 资源文件索引：模型与 LoRA 文件的统一扫描、元数据与分页查询。
//
// 文件系统仍是权威来源；SQLite 保存路径、大小、修改时间与解析后的元数据。
// 扫描按根目录增量更新：大小与修改时间未变的文件不重新读取文件头，已删除的
// 文件从索引中移除。列表接口只返回分页数据，避免一次加载大量文件。

import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  normalizeTrigger,
  readLoraMetadata as readSafetensorsLora,
  readModelMetadata,
} from "../core/safetensors.mjs";
import { db, transaction } from "../core/database.mjs";
import { LORA_DIRS } from "../core/paths.mjs";
import { modelRoots, MODEL_EXTENSIONS } from "../models/roots.mjs";
import { fsCaseInsensitive } from "../core/platform.mjs";
import { readLoraMetadata as readStoredLoraMetadata } from "../loras/metadata.mjs";

const MODEL_SCAN_INTERVAL_MS = 30000;
const LORA_SCAN_INTERVAL_MS = 30000;
const scans = new Map();

function scanTimestamp(kind, key) {
  const row = db().prepare(
    "SELECT scanned_at FROM resource_scans WHERE kind = ? AND key = ?",
  ).get(kind, key);
  return row === undefined ? 0 : row.scanned_at;
}

function markScanned(kind, key, at) {
  db().prepare(`
    INSERT INTO resource_scans (kind, key, scanned_at) VALUES (?, ?, ?)
    ON CONFLICT(kind, key) DO UPDATE SET scanned_at = excluded.scanned_at
  `).run(kind, key, at);
}

function exclusive(key, operation) {
  const existing = scans.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const promise = operation().finally(() => scans.delete(key));
  scans.set(key, promise);
  return promise;
}

function modelMetadata(file, format, previous) {
  if (previous !== null) {
    return previous;
  }
  if (format !== "safetensors") {
    return { title: "", architecture: "", baseModel: "" };
  }
  try {
    return readModelMetadata(file);
  } catch {
    return { title: "", architecture: "", baseModel: "" };
  }
}

function loraMetadata(file, previous) {
  if (previous !== null) {
    return previous;
  }
  let metadata = { trigger: "", baseModel: "", title: "", architecture: "" };
  try {
    metadata = readSafetensorsLora(file);
  } catch {
    // 非 safetensors 或文件头损坏时保留空元数据，文件仍可列出。
  }
  if (metadata.trigger === "") {
    const stored = readStoredLoraMetadata(file);
    metadata = {
      ...metadata,
      trigger: normalizeTrigger(stored?.trigger ?? stored?.trainedWords ?? ""),
      baseModel: metadata.baseModel === "" ? String(stored?.baseModel ?? "") : metadata.baseModel,
    };
  }
  return metadata;
}

function existingFiles(kind, rootId) {
  const rows = db().prepare(`
    SELECT path, bytes, modified_ms, metadata, extra FROM resource_files
    WHERE kind = ? AND root_id = ?
  `).all(kind, rootId);
  const map = new Map();
  for (const row of rows) {
    map.set(row.path, row);
  }
  return map;
}

async function collectFiles({
  kind,
  rootId,
  directory,
  prefix,
  extra,
  sourceDirectory,
  seen,
  existing,
  changes,
  visited,
}) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    // 隐藏目录与隐藏文件通常是缓存或版本库，不属于模型清单。
    if (entry.name.startsWith(".")) {
      continue;
    }
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = path.join(directory, entry.name);
    let isDirectory = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const info = await stat(full);
        isDirectory = info.isDirectory();
        isFile = info.isFile();
      } catch {
        // 断开的符号链接直接跳过。
        continue;
      }
    }
    if (isDirectory) {
      if (kind === "model" && entry.name === "loras" && prefix === "") {
        continue;
      }
      let real;
      try {
        real = await realpath(full);
      } catch {
        continue;
      }
      // 跟随符号链接目录，但按真实路径防止循环。
      if (visited.has(real)) {
        continue;
      }
      visited.add(real);
      await collectFiles({
        kind,
        rootId,
        directory: full,
        prefix: relative,
        extra,
        sourceDirectory,
        seen,
        existing,
        changes,
        visited,
      });
      continue;
    }
    if (!isFile) {
      continue;
    }
    const extension = path.extname(entry.name).toLowerCase();
    if (kind === "model" && !MODEL_EXTENSIONS.has(extension)) {
      continue;
    }
    if (kind === "lora" && extension !== ".safetensors") {
      continue;
    }
    if (seen.has(relative)) {
      continue;
    }
    let info;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    seen.add(relative);
    const previous = existing.get(relative) ?? null;
    if (
      previous !== null
      && previous.bytes === info.size
      && previous.modified_ms === Math.trunc(info.mtimeMs)
    ) {
      continue;
    }
    const format = extension.slice(1);
    const metadata = kind === "model"
      ? modelMetadata(full, format, previous === null ? null : JSON.parse(previous.metadata))
      : loraMetadata(full, previous === null ? null : JSON.parse(previous.metadata));
    changes.push({
      rootId,
      kind,
      path: relative,
      category: relative.includes("/") ? relative.split("/")[0] : "",
      extra: extra ? 1 : 0,
      sourceDirectory,
      bytes: info.size,
      modifiedMs: Math.trunc(info.mtimeMs),
      format,
      metadata,
    });
  }
}

function persistScan({ kind, rootId, seen, changes, scannedAt, existing }) {
  const insert = db().prepare(`
    INSERT INTO resource_files (
      root_id, kind, path, category, extra, source_directory, bytes,
      modified_ms, format, metadata, scanned_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(root_id, path) DO UPDATE SET
      kind = excluded.kind,
      category = excluded.category,
      extra = excluded.extra,
      source_directory = excluded.source_directory,
      bytes = excluded.bytes,
      modified_ms = excluded.modified_ms,
      format = excluded.format,
      metadata = excluded.metadata,
      scanned_at = excluded.scanned_at
  `);
  transaction((database) => {
    for (const item of changes) {
      insert.run(
        item.rootId, item.kind, item.path, item.category, item.extra, item.sourceDirectory,
        item.bytes, item.modifiedMs, item.format, JSON.stringify(item.metadata), scannedAt,
      );
    }
    const remove = database.prepare(
      "DELETE FROM resource_files WHERE kind = ? AND root_id = ? AND path = ?",
    );
    for (const file of existing.keys()) {
      if (!seen.has(file)) {
        remove.run(kind, rootId, file);
      }
    }
  });
}

async function visitedDirs(directory) {
  const visited = new Set();
  try {
    visited.add(await realpath(directory));
  } catch {
    // 目录不存在时仍交给 collectFiles 处理。
  }
  return visited;
}

export function scanModelResources({ force = false } = {}) {
  const last = scanTimestamp("model", "all");
  if (!force && Date.now() - last < MODEL_SCAN_INTERVAL_MS) {
    return Promise.resolve();
  }
  return exclusive("model", async () => {
    const roots = modelRoots();
    const active = new Set();
    for (const root of roots) {
      active.add(root.id);
      if (!root.available || root.id === "openvino") {
        db().prepare("DELETE FROM resource_files WHERE kind = 'model' AND root_id = ?").run(root.id);
        continue;
      }
      const existing = existingFiles("model", root.id);
      const seen = new Set();
      const changes = [];
      const directories = root.directories ?? [root.directory];
      for (const [index, directory] of directories.entries()) {
        await collectFiles({
          kind: "model",
          rootId: root.id,
          directory,
          prefix: "",
          extra: index > 0,
          sourceDirectory: directory,
          seen,
          existing,
          changes,
          visited: await visitedDirs(directory),
        });
      }
      for (const extra of root.extraPaths ?? []) {
        if (extra.category === "loras") {
          continue;
        }
        await collectFiles({
          kind: "model",
          rootId: root.id,
          directory: extra.directory,
          prefix: extra.category,
          extra: true,
          sourceDirectory: extra.directory,
          seen,
          existing,
          changes,
          visited: await visitedDirs(extra.directory),
        });
      }
      persistScan({ kind: "model", rootId: root.id, seen, changes, existing, scannedAt: Date.now() });
    }
    const staleRoots = db().prepare(
      "SELECT DISTINCT root_id FROM resource_files WHERE kind = 'model'",
    ).all().map((row) => row.root_id).filter((rootId) => !active.has(rootId));
    for (const rootId of staleRoots) {
      db().prepare("DELETE FROM resource_files WHERE kind = 'model' AND root_id = ?").run(rootId);
    }
    markScanned("model", "all", Date.now());
  });
}

export function scanLoraResources({ force = false } = {}) {
  const last = scanTimestamp("lora", "all");
  if (!force && Date.now() - last < LORA_SCAN_INTERVAL_MS) {
    return Promise.resolve();
  }
  return exclusive("lora", async () => {
    const existing = existingFiles("lora", "loras");
    const seen = new Set();
    const changes = [];
    for (const [index, directory] of LORA_DIRS.entries()) {
      await collectFiles({
        kind: "lora",
        rootId: "loras",
        directory,
        prefix: index === 0 ? "" : `@${index}`,
        extra: index > 0,
        sourceDirectory: directory,
        seen,
        existing,
        changes,
        visited: await visitedDirs(directory),
      });
    }
    persistScan({ kind: "lora", rootId: "loras", seen, changes, existing, scannedAt: Date.now() });
    markScanned("lora", "all", Date.now());
  });
}

function resourceItem(row, rootId) {
  return {
    root: rootId,
    path: row.path,
    category: row.category,
    label: path.basename(row.path, path.extname(row.path)),
    bytes: row.bytes,
    modified: row.modified_ms,
    format: row.format,
    extra: row.extra === 1,
    sourceDirectory: row.source_directory,
    ...JSON.parse(row.metadata),
  };
}

export function modelRootStats(roots) {
  const summary = db().prepare(`
    SELECT root_id, COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS total
    FROM resource_files WHERE kind = 'model' GROUP BY root_id
  `).all();
  const categories = db().prepare(`
    SELECT root_id, category, COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS total
    FROM resource_files WHERE kind = 'model' GROUP BY root_id, category
    ORDER BY root_id, category
  `).all();
  const byRoot = new Map(summary.map((row) => [row.root_id, row]));
  const byCategory = new Map();
  for (const row of categories) {
    const list = byCategory.get(row.root_id) ?? [];
    list.push({ id: row.category, count: row.count, totalBytes: row.total });
    byCategory.set(row.root_id, list);
  }
  return roots.map((root) => {
    const totals = byRoot.get(root.id);
    return {
      id: root.id,
      label: root.label,
      directory: root.directory,
      directories: root.directories ?? [root.directory],
      owner: root.owner,
      available: root.available,
      primaryExists: root.primaryExists,
      extraPaths: root.extraPaths ?? [],
      count: totals?.count ?? 0,
      totalBytes: totals?.total ?? 0,
      categories: byCategory.get(root.id) ?? [],
    };
  });
}

export function modelFilePage({
  rootId,
  offset = 0,
  limit = 100,
  q = "",
  category = "",
} = {}) {
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(500, Math.max(1, Number(limit) || 100));
  const keyword = String(q ?? "").trim().toLowerCase();
  const categoryFilter = String(category ?? "").trim();
  const where = ["kind = 'model'", "root_id = ?"];
  const params = [rootId];
  if (categoryFilter !== "") {
    where.push("category = ?");
    params.push(categoryFilter);
  }
  if (keyword !== "") {
    where.push("(lower(path) LIKE ? OR lower(metadata) LIKE ?)");
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  const clause = where.join(" AND ");
  const total = db().prepare(`SELECT COUNT(*) AS count FROM resource_files WHERE ${clause}`).get(...params).count;
  const rows = db().prepare(`
    SELECT path, category, extra, source_directory, bytes, modified_ms, format, metadata
    FROM resource_files WHERE ${clause}
    ORDER BY path COLLATE NOCASE
    LIMIT ? OFFSET ?
  `).all(...params, size, start);
  return {
    items: rows.map((row) => resourceItem(row, rootId)),
    total,
    offset: start,
    limit: size,
    nextOffset: start + rows.length < total ? start + rows.length : null,
  };
}

export function loraFilePage({ offset = 0, limit = 100, q = "" } = {}) {
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(500, Math.max(1, Number(limit) || 100));
  const keyword = String(q ?? "").trim().toLowerCase();
  const where = ["kind = 'lora'"];
  const params = [];
  if (keyword !== "") {
    where.push("(lower(path) LIKE ? OR lower(metadata) LIKE ?)");
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  const clause = where.join(" AND ");
  const total = db().prepare(`SELECT COUNT(*) AS count FROM resource_files WHERE ${clause}`).get(...params).count;
  const rows = db().prepare(`
    SELECT path, category, extra, source_directory, bytes, modified_ms, format, metadata
    FROM resource_files WHERE ${clause}
    ORDER BY path COLLATE NOCASE
    LIMIT ? OFFSET ?
  `).all(...params, size, start);
  return {
    items: rows.map((row) => resourceItem(row, "loras")),
    total,
    offset: start,
    limit: size,
    nextOffset: start + rows.length < total ? start + rows.length : null,
  };
}

export function allLoraFiles() {
  const rows = db().prepare(`
    SELECT path, category, extra, source_directory, bytes, modified_ms, format, metadata
    FROM resource_files WHERE kind = 'lora' ORDER BY path COLLATE NOCASE
  `).all();
  return rows.map((row) => resourceItem(row, "loras"));
}

// 按路径精确取 LoRA 文件；用于确认切换模型后已选条目仍然存在。
export function loraFilesByPaths(paths) {
  const unique = [...new Set((paths ?? []).filter((item) => typeof item === "string" && item !== ""))];
  if (unique.length === 0) {
    return [];
  }
  const placeholders = unique.map(() => "?").join(", ");
  const selector = fsCaseInsensitive() ? "path COLLATE NOCASE IN" : "path IN";
  const rows = db().prepare(`
    SELECT path, category, extra, source_directory, bytes, modified_ms, format, metadata
    FROM resource_files
    WHERE kind = 'lora' AND ${selector} (${placeholders})
    ORDER BY path COLLATE NOCASE
  `).all(...unique);
  return rows.map((row) => resourceItem(row, "loras"));
}

export function loraStats() {
  const row = db().prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS total
    FROM resource_files WHERE kind = 'lora'
  `).get();
  return { count: row.count, totalBytes: row.total };
}

export function modelFileNamed(fileName) {
  const name = String(fileName ?? "");
  if (name === "") {
    return false;
  }
  // Windows/macOS 文件系统不区分大小写；Linux 必须精确匹配路径或以
  // "/文件名" 结尾，避免把 Foo.safetensors 当成 foo.safetensors。
  const row = fsCaseInsensitive()
    ? db().prepare(`
      SELECT 1 AS present FROM resource_files
      WHERE kind = 'model' AND (path = ? COLLATE NOCASE OR path LIKE ? COLLATE NOCASE)
      LIMIT 1
    `).get(name, `%/${name}`)
    : db().prepare(`
      SELECT 1 AS present FROM resource_files
      WHERE kind = 'model' AND (path = ? OR substr(path, -length(?)) = ?)
      LIMIT 1
    `).get(name, `/${name}`, `/${name}`);
  return row !== undefined;
}

export function deleteResourceFile(rootId, relative) {
  db().prepare("DELETE FROM resource_files WHERE root_id = ? AND path = ?").run(rootId, relative);
}
