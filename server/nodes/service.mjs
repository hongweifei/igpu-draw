// 节点服务身份：节点执行与节点代理使用的机器级凭证与固定执行账号。
//
// 节点服务令牌只用于协调端访问节点的 /api/node/* 接口，不绑定任何账号。
// 节点的模型、工作流与运行配置属于机器并由所有账号共享；生成结果仍由
// 协调端请求账号保存，节点不保存任何账号的结果内容。

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "../core/database.mjs";
import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";

const TOKEN_KEY = "node-service-token";
const TOKEN_PREFIX = "igpu_node_";
let cachedToken = null;

function digest(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function createToken() {
  return `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function nodeServiceToken() {
  if (cachedToken !== null) {
    return cachedToken;
  }
  const stored = readMachineSetting(TOKEN_KEY, "");
  if (typeof stored === "string" && stored.startsWith(TOKEN_PREFIX) && stored.length > TOKEN_PREFIX.length) {
    cachedToken = stored;
    return cachedToken;
  }
  cachedToken = createToken();
  writeMachineSetting(TOKEN_KEY, cachedToken);
  return cachedToken;
}

export function rotateNodeServiceToken() {
  cachedToken = createToken();
  writeMachineSetting(TOKEN_KEY, cachedToken);
  return cachedToken;
}

export function verifyNodeServiceToken(value) {
  if (typeof value !== "string" || !value.startsWith(TOKEN_PREFIX)) {
    return false;
  }
  const expected = digest(nodeServiceToken());
  const supplied = digest(value);
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}

// 节点执行账号固定为节点上首个启用的管理员，避免随请求令牌变化。
// 该账号只提供节点级执行上下文，共享模型与工作流不属于单个账号。
export function nodeServiceOwner() {
  const row = db().prepare(
    "SELECT id, name FROM users WHERE role = 'admin' AND disabled = 0 ORDER BY created_at, rowid LIMIT 1",
  ).get();
  if (row === undefined) {
    const error = new Error("节点没有可用的管理员账号");
    error.status = 503;
    throw error;
  }
  return { id: row.id, name: row.name };
}

export function nodeServiceScope() {
  const owner = nodeServiceOwner();
  return { userId: owner.id, key: owner.id };
}
