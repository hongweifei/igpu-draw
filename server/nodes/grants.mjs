// 节点授权：管理员隐式访问全部节点，成员需要显式授权。
//
// 授权只决定节点与节点模型是否可用，不改变内容范围；生成结果始终保存到
// 发起请求的协调端账号。

import { db, transaction } from "../core/database.mjs";
import { currentScope, scopeKey } from "../core/scopes.mjs";
import { LOCAL_NODE_ID } from "./constants.mjs";


function userRow(userId) {
  return db().prepare(
    "SELECT id, role, disabled FROM users WHERE id = ?",
  ).get(String(userId ?? ""));
}

export function nodeGrantUserIds(nodeId) {
  const id = String(nodeId ?? "").trim();
  if (id === "" || id === LOCAL_NODE_ID) {
    return [];
  }
  return db().prepare(
    "SELECT user_id FROM node_grants WHERE node_id = ? ORDER BY created_at, user_id",
  ).all(id).map((row) => row.user_id);
}

export function setNodeGrants(nodeId, userIds) {
  const id = String(nodeId ?? "").trim();
  if (id === "" || id === LOCAL_NODE_ID) {
    throw new Error("本机节点不需要授权");
  }
  const requested = [...new Set(
    (Array.isArray(userIds) ? userIds : [])
      .filter((value) => typeof value === "string")
      .map((value) => value.trim())
      .filter((value) => value !== ""),
  )];
  for (const userId of requested) {
    if (userRow(userId) === undefined) {
      throw new Error(`账号不存在：${userId}`);
    }
  }
  const now = Date.now();
  transaction((database) => {
    database.prepare("DELETE FROM node_grants WHERE node_id = ?").run(id);
    const insert = database.prepare(
      "INSERT INTO node_grants (node_id, user_id, created_at) VALUES (?, ?, ?)",
    );
    for (const userId of requested) {
      insert.run(id, userId, now);
    }
  });
  return nodeGrantUserIds(id);
}

export function clearNodeGrants(nodeId) {
  db().prepare("DELETE FROM node_grants WHERE node_id = ?").run(String(nodeId ?? ""));
}

export function canUseNode(nodeId, scope = currentScope()) {
  const id = String(nodeId ?? "").trim();
  if (id === "" || id === LOCAL_NODE_ID) {
    return true;
  }
  const user = userRow(scopeKey(scope));
  if (user === undefined || user.disabled !== 0) {
    return false;
  }
  if (user.role === "admin") {
    return true;
  }
  return db().prepare(
    "SELECT 1 AS granted FROM node_grants WHERE node_id = ? AND user_id = ?",
  ).get(id, user.id) !== undefined;
}
