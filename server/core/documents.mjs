// 账号级文档：在线模型、联网搜索、自定义模型与用户工作流共用一张表。
//
// 文档值以 JSON 保存，键由分类与名称组成；自定义模型与工作流按名称排序，
// 需要稳定顺序的数据使用 ordinal。

import { db, transaction } from "./database.mjs";
import { currentScope, scopeKey } from "./scopes.mjs";

function parse(data) {
  return JSON.parse(data);
}

export function readDocument(kind, name, scope = currentScope()) {
  const row = db().prepare(
    "SELECT data FROM documents WHERE scope_id = ? AND kind = ? AND name = ?",
  ).get(scopeKey(scope), kind, name);
  return row === undefined ? null : parse(row.data);
}

export function documentExists(kind, name, scope = currentScope()) {
  const row = db().prepare(
    "SELECT 1 AS present FROM documents WHERE scope_id = ? AND kind = ? AND name = ?",
  ).get(scopeKey(scope), kind, name);
  return row !== undefined;
}

export function writeDocument(kind, name, value, { scope = currentScope(), ordinal = 0 } = {}) {
  db().prepare(`
    INSERT INTO documents (scope_id, kind, name, ordinal, data, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope_id, kind, name) DO UPDATE SET
      ordinal = excluded.ordinal,
      data = excluded.data,
      updated_at = excluded.updated_at
  `).run(scopeKey(scope), kind, name, ordinal, JSON.stringify(value), Date.now());
}

export function listDocuments(kind, scope = currentScope()) {
  return db().prepare(
    "SELECT name, ordinal, data, updated_at FROM documents WHERE scope_id = ? AND kind = ? ORDER BY ordinal, name",
  ).all(scopeKey(scope), kind).map((row) => ({
    name: row.name,
    ordinal: row.ordinal,
    data: parse(row.data),
    updatedAt: row.updated_at,
  }));
}

export function deleteDocument(kind, name, scope = currentScope()) {
  return db().prepare(
    "DELETE FROM documents WHERE scope_id = ? AND kind = ? AND name = ?",
  ).run(scopeKey(scope), kind, name).changes > 0;
}

export function replaceDocuments(kind, entries, scope = currentScope()) {
  const owner = scopeKey(scope);
  const insert = db().prepare(
    "INSERT INTO documents (scope_id, kind, name, ordinal, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  transaction((database) => {
    database.prepare("DELETE FROM documents WHERE scope_id = ? AND kind = ?").run(owner, kind);
    const now = Date.now();
    for (const [index, entry] of entries.entries()) {
      insert.run(owner, kind, entry.name, entry.ordinal ?? index, JSON.stringify(entry.data), now);
    }
  });
}
