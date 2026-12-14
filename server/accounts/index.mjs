// 账号管理：管理员创建账号、调整角色、停用账号、重置密码与删除账号。
//
// 密码与会话由 core/auth.mjs 维护；这里只处理账号记录与账号数据清理。
// 角色只有管理员与成员两种，至少保留一个已启用的管理员。

import { randomUUID } from "node:crypto";
import {
  ACCOUNT_ROLES,
  AuthError,
  cleanName,
  cleanPassword,
  createSession,
  nameKey,
  nameTaken,
  passwordRecord,
  verifyPassword,
} from "../core/auth.mjs";
import { db, transaction } from "../core/database.mjs";
import { hasActiveJobForScope } from "../generation/jobs.mjs";
import { deleteScopeResults } from "../results/index.mjs";

const ROLES = new Set(ACCOUNT_ROLES);

function normalizeRole(value, fallback = null) {
  if (value === undefined && fallback !== null) {
    return fallback;
  }
  if (!ROLES.has(value)) {
    throw new AuthError("角色不合法");
  }
  return value;
}

function userRow(id) {
  const row = db().prepare(
    "SELECT id, name, role, disabled, created_at FROM users WHERE id = ?",
  ).get(String(id ?? ""));
  return row === undefined ? null : row;
}

function requireUser(id) {
  const row = userRow(id);
  if (row === null) {
    throw new AuthError("账号不存在", 404);
  }
  return row;
}

function assertKeepsAdmin(target) {
  if (target.role !== "admin" || target.disabled !== 0) {
    return;
  }
  const others = db().prepare(
    "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?",
  ).get(target.id).count;
  if (others === 0) {
    throw new AuthError("至少需要保留一个已启用的管理员", 409);
  }
}

function userView(row, actingId) {
  const now = Date.now();
  const sessions = db().prepare(
    "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND expires_at > ?",
  ).get(row.id, now).count;
  const results = db().prepare(
    "SELECT COUNT(*) AS count FROM results WHERE scope_id = ?",
  ).get(row.id).count;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    disabled: row.disabled !== 0,
    createdAt: row.created_at,
    sessions,
    results,
    self: row.id === actingId,
  };
}

export function listAccounts(actingId) {
  return db().prepare(
    "SELECT id, name, role, disabled, created_at FROM users ORDER BY created_at, rowid",
  ).all().map((row) => userView(row, actingId));
}

export async function createAccount(name, password, role) {
  const clean = cleanName(name, "账号");
  if (nameTaken(clean)) {
    throw new AuthError("用户名已存在", 409);
  }
  const targetRole = normalizeRole(role, "member");
  const record = await passwordRecord(cleanPassword(password));
  const id = `u-${randomUUID().slice(0, 8)}`;
  db().prepare(
    "INSERT INTO users (id, name, name_key, password_salt, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
  ).run(id, clean, nameKey(clean), record.salt, record.hash, targetRole, Date.now());
  return userView(requireUser(id), null);
}

export function setAccountRole(actingId, id, value) {
  const target = requireUser(id);
  const role = normalizeRole(value);
  if (target.id === actingId) {
    throw new AuthError("不能调整当前登录账号的角色", 409);
  }
  if (target.role === role) {
    return userView(target, actingId);
  }
  if (target.role === "admin" && role !== "admin") {
    assertKeepsAdmin(target);
  }
  db().prepare("UPDATE users SET role = ? WHERE id = ?").run(role, target.id);
  return userView(requireUser(target.id), actingId);
}

export function setAccountDisabled(actingId, id, disabled) {
  const target = requireUser(id);
  if (target.id === actingId) {
    throw new AuthError("不能停用当前登录账号", 409);
  }
  if (typeof disabled !== "boolean") {
    throw new AuthError("账号状态不合法");
  }
  if (disabled && target.role === "admin") {
    assertKeepsAdmin(target);
  }
  const next = disabled ? 1 : 0;
  transaction((database) => {
    database.prepare("UPDATE users SET disabled = ? WHERE id = ?").run(next, target.id);
    if (disabled) {
      database.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    }
  });
  return userView(requireUser(target.id), actingId);
}

export async function resetAccountPassword(actingId, id, password) {
  const target = requireUser(id);
  if (target.id === actingId) {
    throw new AuthError("请通过账号菜单修改当前账号的密码", 409);
  }
  const record = await passwordRecord(cleanPassword(password));
  transaction((database) => {
    database.prepare(
      "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
    ).run(record.salt, record.hash, target.id);
    database.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
  });
  return userView(requireUser(target.id), actingId);
}

export async function changeOwnPassword(userId, currentPassword, password) {
  const user = db().prepare(
    "SELECT id, name, role, password_salt, password_hash FROM users WHERE id = ?",
  ).get(userId);
  if (user === undefined) {
    throw new AuthError("账号不存在", 404);
  }
  if (!(await verifyPassword(user, String(currentPassword ?? "")))) {
    throw new AuthError("当前密码不正确", 401);
  }
  const record = await passwordRecord(cleanPassword(password));
  db().prepare(
    "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
  ).run(record.salt, record.hash, user.id);
  db().prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
  return {
    token: createSession(user.id),
    scope: user.id,
    user: { id: user.id, name: user.name, role: user.role },
  };
}

export async function deleteAccount(actingId, id) {
  const target = requireUser(id);
  if (target.id === actingId) {
    throw new AuthError("不能删除当前登录账号", 409);
  }
  if (target.role === "admin") {
    assertKeepsAdmin(target);
  }
  if (hasActiveJobForScope(target.id)) {
    throw new AuthError("该账号有正在运行的作业，结束作业后再删除", 409);
  }
  await deleteScopeResults({ userId: target.id, key: target.id });
  transaction((database) => {
    database.prepare("DELETE FROM documents WHERE scope_id = ?").run(target.id);
    database.prepare("DELETE FROM gateway_keys WHERE scope_id = ?").run(target.id);
    database.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    database.prepare("DELETE FROM users WHERE id = ?").run(target.id);
  });
  return { removed: true };
}
