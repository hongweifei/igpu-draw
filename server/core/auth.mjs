// 账号、密码与会话：用户通过密码登录，会话决定内容范围。
//
// 用户注册表保存在 config/users.json，密码使用 scrypt 加盐哈希；会话令牌
// 以 SHA-256 摘要写入 config/auth-sessions.json，Cookie 只保存原始随机令牌。

import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { CONFIG_DIR } from "./paths.mjs";

const scrypt = promisify(scryptCallback);
const USERS_FILE = path.join(CONFIG_DIR, "users.json");
const SESSIONS_FILE = path.join(CONFIG_DIR, "auth-sessions.json");
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_USER_ID = "local";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = "igpu_session";
const SCOPE_COOKIE = "igpu_scope";
let registryCache = null;
let registrySignature = "";
let sessionsCache = null;
let writeChain = Promise.resolve();

export class AuthError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

function defaultRegistry() {
  return {
    users: [
      {
        id: DEFAULT_USER_ID,
        name: "本地用户",
        passwordSalt: "",
        passwordHash: "",
      },
    ],
  };
}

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

function normalizeRegistry(raw) {
  if (typeof raw !== "object" || raw === null || !Array.isArray(raw.users) || raw.users.length === 0) {
    return defaultRegistry();
  }
  const users = [];
  for (const item of raw.users) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const id = typeof item.id === "string" && ID_PATTERN.test(item.id) ? item.id : null;
    const name = typeof item.name === "string" && item.name !== "" ? item.name : id;
    if (id === null || name === null) {
      continue;
    }
    users.push({
      id,
      name,
      passwordSalt: typeof item.passwordSalt === "string" ? item.passwordSalt : "",
      passwordHash: typeof item.passwordHash === "string" ? item.passwordHash : "",
    });
  }
  if (!users.some((user) => user.id === DEFAULT_USER_ID)) {
    users.unshift(defaultRegistry().users[0]);
  }
  return { users };
}

export function userRegistry() {
  try {
    const info = readFileSync(USERS_FILE, "utf8");
    const signature = `${USERS_FILE}:${info.length}:${info.slice(0, 32)}`;
    if (registryCache !== null && registrySignature === signature) {
      return registryCache;
    }
    registryCache = normalizeRegistry(JSON.parse(info));
    registrySignature = signature;
    return registryCache;
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
    registryCache = defaultRegistry();
    registrySignature = "missing";
    return registryCache;
  }
}

function writeRegistry(registry) {
  writeChain = writeChain.then(async () => {
    await mkdir(CONFIG_DIR, { recursive: true });
    const temporary = `${USERS_FILE}.tmp`;
    await writeFile(temporary, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
    await rename(temporary, USERS_FILE);
    registryCache = normalizeRegistry(registry);
    registrySignature = "";
  });
  return writeChain;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
  };
}

function userById(userId) {
  return userRegistry().users.find((user) => user.id === userId) ?? null;
}

export function setupRequired() {
  return !userRegistry().users.some((user) => user.passwordHash && user.passwordSalt);
}

export function registrationAllowed() {
  return process.env.IGPU_DRAW_ALLOW_REGISTRATION !== "false";
}

async function passwordRecord(password) {
  const salt = randomBytes(16).toString("base64");
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: hash.toString("base64") };
}

async function verifyPassword(user, password) {
  if (user.passwordHash === "" || user.passwordSalt === "") {
    return false;
  }
  const expected = Buffer.from(user.passwordHash, "base64");
  const actual = await scrypt(String(password), user.passwordSalt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function nameConflict(users, name, exceptId = null) {
  const normalized = name.toLocaleLowerCase();
  return users.some((user) => user.id !== exceptId && user.name.toLocaleLowerCase() === normalized);
}

function loadSessions() {
  if (sessionsCache !== null) {
    return sessionsCache;
  }
  const sessions = new Map();
  try {
    const saved = JSON.parse(readFileSync(SESSIONS_FILE, "utf8"));
    if (Array.isArray(saved)) {
      const now = Date.now();
      for (const item of saved) {
        if (item !== null && typeof item === "object" && typeof item.tokenHash === "string"
          && typeof item.userId === "string" && Number(item.expiresAt) > now) {
          sessions.set(item.tokenHash, {
            userId: item.userId,
            expiresAt: Number(item.expiresAt),
          });
        }
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
  sessionsCache = sessions;
  return sessions;
}

function persistSessions() {
  const sessions = [...loadSessions()].map(([tokenHash, session]) => ({ tokenHash, ...session }));
  writeChain = writeChain.then(async () => {
    await mkdir(CONFIG_DIR, { recursive: true });
    const temporary = `${SESSIONS_FILE}.tmp`;
    await writeFile(temporary, `${JSON.stringify(sessions, null, 2)}\n`, "utf8");
    await rename(temporary, SESSIONS_FILE);
  });
  return writeChain;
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

function scopeForSession(session) {
  const user = userById(session.userId);
  if (user === null) {
    return null;
  }
  return { userId: user.id, key: user.id };
}

export function sessionFromRequest(request) {
  const token = sessionToken(request);
  if (token === "") {
    return null;
  }
  const hash = tokenHash(token);
  const sessions = loadSessions();
  const session = sessions.get(hash);
  if (session === undefined) {
    return null;
  }
  if (session.expiresAt <= Date.now()) {
    sessions.delete(hash);
    void persistSessions();
    return null;
  }
  return { token, tokenHash: hash, session, user: userById(session.userId) };
}

export function scopeFromRequest(request) {
  const current = sessionFromRequest(request);
  return current === null ? null : scopeForSession(current.session);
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

async function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  loadSessions().set(tokenHash(token), {
    userId,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  await persistSessions();
  return token;
}

export async function setupAccount(name, password) {
  if (!setupRequired()) {
    throw new AuthError("账号已经初始化", 409);
  }
  const registry = userRegistry();
  const target = registry.users.find((user) => user.id === DEFAULT_USER_ID) ?? registry.users[0];
  const clean = cleanName(name, "账号");
  if (nameConflict(registry.users, clean, target.id)) {
    throw new AuthError("用户名已存在", 409);
  }
  const record = await passwordRecord(cleanPassword(password));
  target.name = clean;
  target.passwordSalt = record.salt;
  target.passwordHash = record.hash;
  await writeRegistry(registry);
  const token = await createSession(target.id);
  return { token, scope: target.id, user: publicUser(target) };
}

export async function registerAccount(name, password) {
  if (!registrationAllowed()) {
    throw new AuthError("当前未开放注册", 403);
  }
  if (setupRequired()) {
    throw new AuthError("请先完成首个账号初始化", 409);
  }
  const registry = userRegistry();
  const clean = cleanName(name, "账号");
  if (nameConflict(registry.users, clean)) {
    throw new AuthError("用户名已存在", 409);
  }
  const record = await passwordRecord(cleanPassword(password));
  const user = {
    id: `u-${randomUUID().slice(0, 8)}`,
    name: clean,
    passwordSalt: record.salt,
    passwordHash: record.hash,
  };
  registry.users.push(user);
  await writeRegistry(registry);
  const token = await createSession(user.id);
  return { token, scope: user.id, user: publicUser(user) };
}

export async function login(name, password) {
  const clean = cleanName(name, "账号");
  const user = userRegistry().users.find((entry) => entry.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
  if (user === undefined || !(await verifyPassword(user, String(password ?? "")))) {
    throw new AuthError("用户名或密码不正确", 401);
  }
  const token = await createSession(user.id);
  return { token, scope: user.id, user: publicUser(user) };
}

export async function logout(request) {
  const current = sessionFromRequest(request);
  if (current !== null) {
    loadSessions().delete(current.tokenHash);
    await persistSessions();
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
