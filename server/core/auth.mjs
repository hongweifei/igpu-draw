// 账号、密码与会话：用户通过密码登录，会话决定内容范围。
//
// 用户、密码哈希与会话摘要保存在 SQLite；密码使用 scrypt 加盐哈希，
// 会话令牌以 SHA-256 摘要存储，Cookie 只保存原始随机令牌。

import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "./database.mjs";
import { runtimeSettings } from "./runtime-settings.mjs";

const scrypt = promisify(scryptCallback);
const DEFAULT_USER_ID = "local";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = "igpu_session";
const SCOPE_COOKIE = "igpu_scope";

export class AuthError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export const ACCOUNT_ROLES = ["admin", "member"];

function cleanName(value, label) {
  const name = typeof value === "string" ? value.trim().slice(0, 40) : "";
  if (name === "") {
    throw new AuthError(`请填写${label}名称`);
  }
  return name;
}

function cleanPassword(value) {
  const password = typeof value === "string" ? value : "";
  if (password.length < 6 || password.length > 200) {
    throw new AuthError("密码长度需要在 6 到 200 位之间");
  }
  return password;
}

function nameKey(name) {
  return name.toLocaleLowerCase();
}

export function isAdmin(user) {
  return user?.role === "admin";
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
  };
}

function nameTaken(name, exceptId = null) {
  const row = db().prepare(
    "SELECT id FROM users WHERE name_key = ? AND (? IS NULL OR id <> ?)",
  ).get(nameKey(name), exceptId, exceptId);
  return row !== undefined;
}

export { cleanName, cleanPassword, nameKey, nameTaken, passwordRecord, verifyPassword };

export function setupRequired() {
  const row = db().prepare(
    "SELECT COUNT(*) AS count FROM users WHERE password_hash <> '' AND password_salt <> ''",
  ).get();
  return row.count === 0;
}

export function registrationAllowed() {
  return runtimeSettings().registration;
}

async function passwordRecord(password) {
  const salt = randomBytes(16).toString("base64");
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: hash.toString("base64") };
}

async function verifyPassword(user, password) {
  if (user.password_hash === "" || user.password_salt === "") {
    return false;
  }
  const expected = Buffer.from(user.password_hash, "base64");
  const actual = await scrypt(String(password), user.password_salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function cookieValue(header, name) {
  for (const item of String(header ?? "").split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return "";
      }
    }
  }
  return "";
}

function sessionToken(request) {
  return cookieValue(request.headers.cookie, SESSION_COOKIE);
}

export function sessionFromRequest(request) {
  const token = sessionToken(request);
  if (token === "") {
    return null;
  }
  const hash = tokenHash(token);
  const row = db().prepare(`
    SELECT s.user_id AS user_id, s.expires_at AS expires_at,
      u.id AS id, u.name AS name, u.role AS role, u.disabled AS disabled
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hash);
  if (row === undefined) {
    return null;
  }
  if (row.expires_at <= Date.now() || row.disabled !== 0) {
    db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash);
    return null;
  }
  return {
    token,
    tokenHash: hash,
    session: { userId: row.user_id, expiresAt: row.expires_at },
    user: { id: row.id, name: row.name, role: row.role },
  };
}

export function requestIdentity(request) {
  const current = sessionFromRequest(request);
  if (current === null) {
    return null;
  }
  return {
    user: current.user,
    scope: { userId: current.user.id, key: current.user.id },
  };
}

export function scopeFromRequest(request) {
  return requestIdentity(request)?.scope ?? null;
}

export function authView(request) {
  const current = sessionFromRequest(request);
  if (current === null || current.user === null) {
    return {
      authenticated: false,
      setupRequired: setupRequired(),
      registrationAllowed: registrationAllowed(),
    };
  }
  const user = current.user;
  return {
    authenticated: true,
    setupRequired: false,
    registrationAllowed: registrationAllowed(),
    user: publicUser(user),
    scope: user.id,
  };
}

export function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  db().prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  db().prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
  ).run(tokenHash(token), userId, now + SESSION_TTL_MS);
  return token;
}

export async function setupAccount(name, password) {
  if (!setupRequired()) {
    throw new AuthError("账号已经初始化", 409);
  }
  const clean = cleanName(name, "账号");
  const target = db().prepare(
    "SELECT id, name FROM users WHERE id = ?",
  ).get(DEFAULT_USER_ID) ?? db().prepare("SELECT id, name FROM users ORDER BY created_at LIMIT 1").get();
  if (target === undefined) {
    throw new AuthError("账号初始化失败", 500);
  }
  if (nameTaken(clean, target.id)) {
    throw new AuthError("用户名已存在", 409);
  }
  const record = await passwordRecord(cleanPassword(password));
  db().prepare(
    "UPDATE users SET name = ?, name_key = ?, password_salt = ?, password_hash = ?, role = 'admin', disabled = 0 WHERE id = ?",
  ).run(clean, nameKey(clean), record.salt, record.hash, target.id);
  return {
    token: createSession(target.id),
    scope: target.id,
    user: { id: target.id, name: clean, role: "admin" },
  };
}

export async function registerAccount(name, password) {
  if (!registrationAllowed()) {
    throw new AuthError("当前未开放注册", 403);
  }
  if (setupRequired()) {
    throw new AuthError("请先完成首个账号初始化", 409);
  }
  const clean = cleanName(name, "账号");
  if (nameTaken(clean)) {
    throw new AuthError("用户名已存在", 409);
  }
  const record = await passwordRecord(cleanPassword(password));
  const id = `u-${randomUUID().slice(0, 8)}`;
  db().prepare(
    "INSERT INTO users (id, name, name_key, password_salt, password_hash, role, disabled, created_at) VALUES (?, ?, ?, ?, ?, 'member', 0, ?)",
  ).run(id, clean, nameKey(clean), record.salt, record.hash, Date.now());
  return {
    token: createSession(id),
    scope: id,
    user: { id, name: clean, role: "member" },
  };
}

export async function login(name, password) {
  const clean = cleanName(name, "账号");
  const user = db().prepare(
    "SELECT id, name, role, disabled, password_salt, password_hash FROM users WHERE name_key = ?",
  ).get(nameKey(clean));
  if (user === undefined || !(await verifyPassword(user, String(password ?? "")))) {
    throw new AuthError("用户名或密码不正确", 401);
  }
  if (user.disabled !== 0) {
    throw new AuthError("账号已停用，请联系管理员", 403);
  }
  return {
    token: createSession(user.id),
    scope: user.id,
    user: publicUser(user),
  };
}

export async function logout(request) {
  const current = sessionFromRequest(request);
  if (current !== null) {
    db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(current.tokenHash);
  }
}

export function sessionCookie(token) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; HttpOnly; SameSite=Lax`;
}

export function scopeCookie(scope) {
  return `${SCOPE_COOKIE}=${encodeURIComponent(scope)}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; SameSite=Lax`;
}

export function clearCookie(name) {
  return `${name}=; Path=/; Max-Age=0; SameSite=Lax${name === SESSION_COOKIE ? "; HttpOnly" : ""}`;
}

export function sessionCookieName() {
  return SESSION_COOKIE;
}
