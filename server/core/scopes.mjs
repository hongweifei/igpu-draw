// 账号范围：请求上下文与结果目录解析。
//
// 账号和会话在 core/auth.mjs；这里只保存当前请求的账号。账号配置、
// 工作流与生成结果元数据保存在 SQLite，结果媒体文件位于账号结果目录。

import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { RESULTS_DIR } from "./paths.mjs";

const DEFAULT_USER_ID = "local";
const MACHINE_SCOPE_ID = "@machine";
const DEFAULT_SCOPE = { userId: DEFAULT_USER_ID, key: DEFAULT_USER_ID };
const storage = new AsyncLocalStorage();

export function scopeKey(scope) {
  return scope.userId;
}

export function defaultScope() {
  return { ...DEFAULT_SCOPE };
}

// 机器级共享范围：模型、工作流等资源属于当前机器，不属于单个账号。
export function machineScope() {
  return { userId: MACHINE_SCOPE_ID, key: MACHINE_SCOPE_ID };
}

export function withScope(scope, operation) {
  return storage.run(scope, operation);
}

export function currentScope() {
  return storage.getStore() ?? defaultScope();
}

export function resultsDir(scope = currentScope()) {
  return path.join(RESULTS_DIR, "users", scope.userId);
}
