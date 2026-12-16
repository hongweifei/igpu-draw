// 网关 API Key：同时保存令牌与摘要，令牌用于界面随时查看，摘要用于请求反查。
//
// 每个账号的密钥独立保存；网关请求通过 Bearer 令牌反查账号范围，
// 之后所有模型、结果与配置都按该账号执行。网关密钥不用于计算节点认证。

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db } from "../core/database.mjs";
import { currentScope, scopeKey } from "../core/scopes.mjs";

const MAX_KEYS = 20;
const KEY_PREFIX = "igpu_";

function digest(token) {
  return createHash("sha256").update(token).digest("hex");
}

function cleanName(value) {
  const name = typeof value === "string" ? value.trim().slice(0, 60) : "";
  return name === "" ? "未命名密钥" : name;
}

export function gatewayKeys(scope = currentScope()) {
  return db().prepare(`
    SELECT id, name, token, prefix, created_at, last_used_at
    FROM gateway_keys WHERE scope_id = ? ORDER BY created_at
  `).all(scopeKey(scope)).map((row) => ({
    id: row.id,
    name: row.name,
    token: row.token,
    prefix: row.prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  }));
}

export function createGatewayKey(name, scope = currentScope()) {
  const owner = scopeKey(scope);
  const count = db().prepare("SELECT COUNT(*) AS count FROM gateway_keys WHERE scope_id = ?").get(owner).count;
  if (count >= MAX_KEYS) {
    throw new Error(`每个账号最多保存 ${MAX_KEYS} 个网关密钥`);
  }
  const token = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  const id = randomUUID();
  const label = cleanName(name);
  db().prepare(`
    INSERT INTO gateway_keys (id, key_hash, token, scope_id, name, prefix, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, digest(token), token, owner, label, token.slice(0, 12), Date.now());
  return {
    token,
    keys: gatewayKeys(scope),
  };
}

export function rotateGatewayKey(id, scope = currentScope()) {
  const owner = scopeKey(scope);
  const row = db().prepare(
    "SELECT id FROM gateway_keys WHERE id = ? AND scope_id = ?",
  ).get(String(id ?? ""), owner);
  if (row === undefined) {
    throw new Error("网关令牌不存在");
  }
  const token = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  db().prepare(`
    UPDATE gateway_keys
    SET key_hash = ?, token = ?, prefix = ?, last_used_at = NULL
    WHERE id = ? AND scope_id = ?
  `).run(digest(token), token, token.slice(0, 12), row.id, owner);
  return { token, keys: gatewayKeys(scope) };
}

export function deleteGatewayKey(id, scope = currentScope()) {
  const removed = db().prepare(
    "DELETE FROM gateway_keys WHERE id = ? AND scope_id = ?",
  ).run(String(id ?? ""), scopeKey(scope)).changes;
  return { removed: removed > 0, keys: gatewayKeys(scope) };
}

export function scopeFromGatewayKey(token) {
  if (typeof token !== "string" || !token.startsWith(KEY_PREFIX)) {
    return null;
  }
  const row = db().prepare(`
    SELECT k.scope_id AS scope_id, u.disabled AS disabled
    FROM gateway_keys k JOIN users u ON u.id = k.scope_id
    WHERE k.key_hash = ?
  `).get(digest(token));
  if (row === undefined || row.disabled !== 0) {
    return null;
  }
  db().prepare("UPDATE gateway_keys SET last_used_at = ? WHERE key_hash = ?").run(Date.now(), digest(token));
  return { userId: row.scope_id, key: row.scope_id };
}
