// 账号级当前节点上下文：每个账号独立保存当前使用的计算节点。
//
// 默认使用本机节点；保存的远程节点被删除、停用或取消授权时自动回退。
// 工作台与网关默认目标都按账号当前节点解析。

import { readDocument, writeDocument } from "../core/documents.mjs";
import { HttpError } from "../core/http.mjs";
import { LOCAL_NODE_ID } from "./constants.mjs";
import { currentScope } from "../core/scopes.mjs";
import { canUseNode } from "./grants.mjs";
import { remoteNodeViews } from "./node-views.mjs";
import { nodeConfig } from "./registry.mjs";

const KIND = "node-context";
const NAME = "active";

function localNode() {
  return {
    id: LOCAL_NODE_ID,
    name: "本机节点",
    local: true,
    transport: "local",
    enabled: true,
    online: true,
  };
}

function availableEntries(scope = currentScope()) {
  const remote = remoteNodeViews()
    .filter((node) => node.enabled === true && canUseNode(node.id, scope))
    .map((node) => ({
      id: node.id,
      name: node.name,
      local: false,
      transport: node.transport,
      enabled: true,
      online: node.status.online === true,
    }));
  return [localNode(), ...remote];
}

export function activeNodeId(scope = currentScope()) {
  const stored = readDocument(KIND, NAME, scope);
  const id = typeof stored?.id === "string" ? stored.id.trim() : "";
  if (id === "" || id === LOCAL_NODE_ID) {
    return LOCAL_NODE_ID;
  }
  const node = nodeConfig(id);
  if (node !== null && node.enabled === true && canUseNode(id, scope)) {
    return id;
  }
  writeDocument(KIND, NAME, { id: LOCAL_NODE_ID }, { scope });
  return LOCAL_NODE_ID;
}

export function activeNodeMeta(scope = currentScope()) {
  const id = activeNodeId(scope);
  const entry = availableEntries(scope).find((node) => node.id === id) ?? localNode();
  return {
    id: entry.id,
    name: entry.name,
    local: entry.local,
    transport: entry.transport,
    online: entry.online,
  };
}

export function availableNodesView(scope = currentScope()) {
  return {
    activeNodeId: activeNodeId(scope),
    nodes: availableEntries(scope),
  };
}

export function setActiveNode(id, scope = currentScope()) {
  const wanted = typeof id === "string" ? id.trim() : "";
  if (wanted === "") {
    throw new HttpError(400, "缺少节点标识");
  }
  if (wanted !== LOCAL_NODE_ID) {
    const node = nodeConfig(wanted);
    if (node === null || node.enabled !== true) {
      throw new HttpError(400, "计算节点不存在或已停用");
    }
    if (!canUseNode(wanted, scope)) {
      throw new HttpError(403, "当前账号没有该计算节点的使用权限");
    }
  }
  writeDocument(KIND, NAME, { id: wanted }, { scope });
  return availableNodesView(scope);
}

// 生成、装载与预设 LoRA 查询只能作用于当前节点上的模型。
export function ensureActiveNodePreset(preset, scope = currentScope()) {
  const active = activeNodeId(scope);
  if ((preset.nodeId ?? LOCAL_NODE_ID) !== active) {
    throw new HttpError(400, "当前节点不是该模型所在节点，请先切换节点");
  }
}
