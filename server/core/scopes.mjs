// 多用户与环境范围：每个请求在用户/环境上下文中读写内容。
//
// 默认用户与原环境继续使用已有的 config/ 与 results/ 目录；其他用户和环境
// 写入独立目录。模型权重与推理引擎是共享资源，内容库、工作流、自定义模型、
// 外部模型配置与界面设置按范围隔离。

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CONFIG_DIR, RESULTS_DIR } from "./paths.mjs";

const USERS_FILE = path.join(CONFIG_DIR, "users.json");
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_USER_ID = "local";
const DEFAULT_ENVIRONMENT_ID = "default";
const DEFAULT_SCOPE = {
  userId: DEFAULT_USER_ID,
  environmentId: DEFAULT_ENVIRONMENT_ID,
  key: `${DEFAULT_USER_ID}/${DEFAULT_ENVIRONMENT_ID}`,
};
const storage = new AsyncLocalStorage();
let registryCache = null;
let registrySignature = "";

function defaultRegistry() {
  return {
    users: [
      {
        id: DEFAULT_USER_ID,
        name: "本地用户",
        environments: [{ id: DEFAULT_ENVIRONMENT_ID, name: "默认环境" }],
      },
    ],
  };
}

function cleanName(value, label) {
  const name = typeof value === "string" ? value.trim().slice(0, 40) : "";
  if (name === "") {
    throw new Error(`请填写${label}名称`);
  }
  return name;
}

function cleanId(value, label) {
  const id = typeof value === "string" ? value.trim() : "";
  if (!ID_PATTERN.test(id)) {
    throw new Error(`${label}标识不合法`);
  }
  return id;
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
    const environments = Array.isArray(item.environments)
      ? item.environments
        .filter((entry) => entry !== null && typeof entry === "object" && typeof entry.id === "string" && ID_PATTERN.test(entry.id))
        .map((entry) => ({
          id: entry.id,
          name: typeof entry.name === "string" && entry.name !== "" ? entry.name : entry.id,
        }))
      : [];
    if (environments.length === 0) {
      environments.push({ id: DEFAULT_ENVIRONMENT_ID, name: "默认环境" });
    }
    users.push({ id, name, environments });
  }
  if (!users.some((user) => user.id === DEFAULT_USER_ID)) {
    users.unshift(defaultRegistry().users[0]);
  }
  return { users };
}

export function userRegistry() {
  let signature = "missing";
  try {
    const info = readFileSync(USERS_FILE, "utf8");
    signature = `${USERS_FILE}:${info.length}:${info.slice(0, 32)}`;
    if (registryCache !== null && registrySignature === signature) {
      return registryCache;
    }
    registryCache = normalizeRegistry(JSON.parse(info));
    registrySignature = signature;
    return registryCache;
  } catch {
    if (registryCache === null || registrySignature !== "missing") {
      registryCache = defaultRegistry();
      registrySignature = "missing";
    }
    return registryCache;
  }
}

async function writeRegistry(registry) {
  await mkdir(CONFIG_DIR, { recursive: true });
  const temporary = `${USERS_FILE}.tmp`;
  await writeFile(temporary, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  await rename(temporary, USERS_FILE);
  registryCache = normalizeRegistry(registry);
  registrySignature = "";
}

export function scopeKey(scope) {
  return `${scope.userId}/${scope.environmentId}`;
}

export function defaultScope() {
  return { ...DEFAULT_SCOPE };
}

export function resolveScope(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return defaultScope();
  }
  const [userId, environmentId] = value.trim().split("/");
  if (userId === undefined || environmentId === undefined || !ID_PATTERN.test(userId) || !ID_PATTERN.test(environmentId)) {
    return defaultScope();
  }
  const user = userRegistry().users.find((entry) => entry.id === userId);
  if (user === undefined || !user.environments.some((entry) => entry.id === environmentId)) {
    return defaultScope();
  }
  return { userId, environmentId, key: `${userId}/${environmentId}` };
}

function cookieValue(header, name) {
  for (const item of String(header ?? "").split(";")) {
    const [key, ...rest] = item.trim().split("=");
    if (key === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return "";
}

export function scopeFromRequest(request) {
  const header = request.headers["x-igpu-scope"];
  if (typeof header === "string" && header !== "") {
    return resolveScope(header);
  }
  return resolveScope(cookieValue(request.headers.cookie, "igpu_scope"));
}

export function withScope(scope, operation) {
  return storage.run(scope, operation);
}

export function currentScope() {
  return storage.getStore() ?? defaultScope();
}

export function profilesView(active = currentScope()) {
  return {
    active: { userId: active.userId, environmentId: active.environmentId },
    users: userRegistry().users.map((user) => ({
      id: user.id,
      name: user.name,
      environments: user.environments.map((environment) => ({ ...environment })),
    })),
  };
}

export async function createUser(name) {
  const registry = userRegistry();
  const id = `u-${randomUUID().slice(0, 8)}`;
  const environmentId = "default";
  registry.users.push({
    id,
    name: cleanName(name, "用户"),
    environments: [{ id: environmentId, name: "默认环境" }],
  });
  await writeRegistry(registry);
  return { userId: id, environmentId };
}

export async function createEnvironment(userId, name) {
  const user = userRegistry().users.find((entry) => entry.id === cleanId(userId, "用户"));
  if (user === undefined) {
    throw new Error("用户不存在");
  }
  const environmentId = `e-${randomUUID().slice(0, 8)}`;
  user.environments.push({ id: environmentId, name: cleanName(name, "环境") });
  await writeRegistry(userRegistry());
  return { userId: user.id, environmentId };
}

export function selectScope(userId, environmentId) {
  const scope = resolveScope(`${cleanId(userId, "用户")}/${cleanId(environmentId, "环境")}`);
  const user = userRegistry().users.find((entry) => entry.id === scope.userId);
  if (user === undefined || !user.environments.some((entry) => entry.id === scope.environmentId)) {
    throw new Error("用户或环境不存在");
  }
  return scope;
}

function userRoot(scope = currentScope()) {
  return path.join(CONFIG_DIR, "users", scope.userId);
}

export function userSettingsFile(name) {
  return path.join(userRoot(currentScope()), name);
}

export function environmentRoot(scope = currentScope()) {
  return path.join(CONFIG_DIR, "users", scope.userId, "environments", scope.environmentId);
}

export function environmentFile(name) {
  return path.join(environmentRoot(), name);
}

export function workflowsDir(scope = currentScope()) {
  return path.join(environmentRoot(scope), "workflows");
}

export function resultsDir(scope = currentScope()) {
  return path.join(RESULTS_DIR, "users", scope.userId, "environments", scope.environmentId);
}


const RESULT_ID_PATTERN = /^[a-f0-9-]{36}$/i;

async function moveFile(source, target) {
  if (!existsSync(source)) {
    return;
  }
  if (existsSync(target)) {
    throw new Error(`迁移默认环境失败：目标已存在 ${target}`);
  }
  await mkdir(path.dirname(target), { recursive: true });
  await rename(source, target);
}

async function moveDirectoryFiles(source, target) {
  if (!existsSync(source)) {
    return;
  }
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    await moveFile(path.join(source, entry.name), path.join(target, entry.name));
  }
  await rm(source, { recursive: true, force: true });
}

// 一次性把旧版默认目录迁入统一的用户/环境目录。迁移完成后运行时不再区分默认范围。
export async function migrateLegacyScope() {
  const scope = defaultScope();
  const environment = environmentRoot(scope);
  const root = resultsDir(scope);
  await moveFile(path.join(CONFIG_DIR, "models.json"), path.join(environment, "models.json"));
  await moveFile(path.join(CONFIG_DIR, "external-models.json"), path.join(userRoot(scope), "external-models.json"));
  await moveDirectoryFiles(path.join(CONFIG_DIR, "workflows"), path.join(environment, "workflows"));
  await mkdir(root, { recursive: true });
  let entries;
  try {
    entries = await readdir(RESULTS_DIR, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || !RESULT_ID_PATTERN.test(entry.name)) {
      continue;
    }
    await moveFile(path.join(RESULTS_DIR, entry.name), path.join(root, entry.name));
  }
}
