// 计算节点信息：本机节点、转发节点与所有节点视图。

import { PORT } from "../core/paths.mjs";
import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { catalogView } from "../models/catalog.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { nodeIdentity } from "./identity.mjs";
import { nodeGrantUserIds } from "./grants.mjs";
import { nodeCacheEntry, refreshNodes } from "./catalog-cache.mjs";
import { presetSummary, remoteNodeViews } from "./node-views.mjs";
import { activeNodeId } from "./active.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";
import { LOCAL_NODE_ID } from "./constants.mjs";

// 本机节点信息：只包含本机可用且非在线的预设，避免节点之间链式转发。
export async function localNodeInfo() {
  const view = await withReadiness(catalogView(sdPaths()));
  const presets = view.presets.filter(
    (preset) => preset.nodeId === LOCAL_NODE_ID
      && preset.nodeLocal !== false
      && preset.usable === true
      && preset.channel !== "online",
  );
  return {
    node: nodeIdentity(),
    hardware: view.hardware,
    presets,
    backend: view.backend,
  };
}

// 转发节点信息：节点对外暴露当前节点可执行的非在线预设。
// 本机为当前节点时包含本机与启用子节点的转发预设；当前节点为远程 B 时只暴露 B 的预设。
// refreshDepth 限制向下刷新层数，深度为 0 时只使用已有缓存，避免节点环路递归。
export async function forwardingNodeInfo({ refreshDepth = MAX_NODE_FORWARD_DEPTH } = {}) {
  const depth = clampForwardDepth(refreshDepth);
  if (depth > 0) {
    await refreshNodes(null, { refreshDepth: depth - 1 });
  }
  const active = activeNodeId();
  const view = await withReadiness(catalogView(sdPaths()));
  const presets = view.presets.filter(
    (preset) => preset.channel !== "online"
      && preset.usable === true
      && (Number.isInteger(preset.forwardDepth) ? preset.forwardDepth : 0) <= MAX_NODE_FORWARD_DEPTH
      && (active === LOCAL_NODE_ID || (preset.nodeId ?? LOCAL_NODE_ID) === active),
  );
  let hardware = view.hardware;
  let backend = view.backend;
  if (active !== LOCAL_NODE_ID) {
    const info = nodeCacheEntry(active)?.info ?? null;
    if (info?.hardware !== undefined && info?.hardware !== null) {
      hardware = info.hardware;
    }
    if (info?.backend !== undefined && info?.backend !== null) {
      backend = info.backend;
    }
  }
  return {
    node: nodeIdentity(),
    hardware,
    presets,
    backend,
  };
}

export async function localNodeView() {
  const info = await localNodeInfo();
  return {
    id: LOCAL_NODE_ID,
    local: true,
    name: "本机节点",
    transport: "local",
    baseUrl: `http://127.0.0.1:${PORT}`,
    enabled: true,
    hasToken: false,
    status: { online: true, error: "", fetchedAt: Date.now(), lastErrorAt: null },
    node: info.node,
    hardware: info.hardware,
    presets: info.presets.map(presetSummary),
  };
}

export async function allNodeViews() {
  const local = await localNodeView();
  const remote = remoteNodeViews({ includeToken: true }).map((node) => ({
    ...node,
    grants: nodeGrantUserIds(node.id),
  }));
  return [local, ...remote];
}
