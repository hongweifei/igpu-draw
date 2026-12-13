// 账号范围：请求上下文与内容目录解析。
//
// 账号和会话在 core/auth.mjs；这里只保存当前请求的账号，并给出统一的
// 内容、工作流、自定义模型与结果目录。每个账号只有一个内容范围。

import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { CONFIG_DIR, RESULTS_DIR } from "./paths.mjs";

const DEFAULT_USER_ID = "local";
const DEFAULT_SCOPE = { userId: DEFAULT_USER_ID, key: DEFAULT_USER_ID };
const storage = new AsyncLocalStorage();

export function scopeKey(scope) {
  return scope.userId;
}

export function defaultScope() {
  return { ...DEFAULT_SCOPE };
}

export function withScope(scope, operation) {
  return storage.run(scope, operation);
}

export function currentScope() {
  return storage.getStore() ?? defaultScope();
}

function userRoot(scope = currentScope()) {
  return path.join(CONFIG_DIR, "users", scope.userId);
}

export function userFile(name) {
  return path.join(userRoot(), name);
}

export function workflowsDir(scope = currentScope()) {
  return path.join(userRoot(scope), "workflows");
}

export function resultsDir(scope = currentScope()) {
  return path.join(RESULTS_DIR, "users", scope.userId);
}
