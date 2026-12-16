// 计算节点在线信息缓存：探测刷新、链路轮询可见状态与缓存条目读取。
//
// 链路节点每次轮询都刷新在线状态；已在线时最多每 5 秒落盘一次，避免默认
// 200ms 轮询造成持续的 SQLite 写入。探测失败保留上次节点信息并记录错误时间。

import { HttpError } from "../core/http.mjs";
import { fetchNodeInfo } from "./client.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";
import { readCache, readConfig, writeCache } from "./config-store.mjs";

const CACHE_TTL_MS = 20000;
export const NODE_INFO_TIMEOUT_MS = 5000;
const LINK_SEEN_WRITE_MS = 5000;

function updateCacheEntry(nodeId, operation) {
  const cache = readCache();
  const previous = cache[nodeId] ?? null;
  cache[nodeId] = operation(previous);
  writeCache(cache);
}

// 节点每次轮询都刷新在线状态与最后可见时间；已在线时最多每 5 秒落盘一次，
// 避免默认 200ms 轮询造成持续的 SQLite 写入。
export function markNodeSeen(nodeId) {
  const node = readConfig().nodes.find((item) => item.id === nodeId) ?? null;
  if (node === null || node.transport !== "link" || node.enabled !== true) {
    return;
  }
  const cache = readCache();
  const previous = cache[nodeId] ?? null;
  const now = Date.now();
  const lastSeen = Number(previous?.lastSeenAt) || 0;
  if (previous?.online === true && lastSeen > 0 && now - lastSeen < LINK_SEEN_WRITE_MS) {
    return;
  }
  cache[nodeId] = {
    info: previous?.info ?? null,
    fetchedAt: previous?.fetchedAt ?? null,
    online: true,
    error: typeof previous?.error === "string" ? previous.error : "",
    lastErrorAt: previous?.lastErrorAt ?? null,
    lastSeenAt: now,
  };
  writeCache(cache);
}

// 标记链路离线（令牌轮换等），保留上次节点信息与预设缓存。
export function markLinkOffline(nodeId, message) {
  updateCacheEntry(nodeId, (previous) => ({
    info: previous?.info ?? null,
    fetchedAt: previous?.fetchedAt ?? null,
    online: false,
    error: String(message ?? ""),
    lastErrorAt: Date.now(),
    lastSeenAt: previous?.lastSeenAt ?? null,
  }));
}

// 刷新结果落盘：成功覆盖信息，失败保留旧信息并记录错误时间。
async function refreshNodeList(nodes, refreshDepth = MAX_NODE_FORWARD_DEPTH) {
  if (nodes.length === 0) {
    return;
  }
  const results = await Promise.all(nodes.map(async (node) => {
    try {
      const info = await fetchNodeInfo(node, {
        timeoutMs: NODE_INFO_TIMEOUT_MS,
        refreshDepth: clampForwardDepth(refreshDepth),
      });
      return { id: node.id, ok: true, info };
    } catch (error) {
      return { id: node.id, ok: false, error };
    }
  }));
  const now = Date.now();
  const cache = readCache();
  const configured = new Set(readConfig().nodes.map((node) => node.id));
  let changed = false;
  for (const result of results) {
    if (!configured.has(result.id)) {
      continue;
    }
    const previous = cache[result.id] ?? null;
    if (result.ok) {
      cache[result.id] = {
        info: result.info,
        fetchedAt: now,
        online: true,
        error: "",
        lastErrorAt: previous?.lastErrorAt ?? null,
        lastSeenAt: previous?.lastSeenAt ?? null,
      };
    } else {
      cache[result.id] = {
        info: previous?.info ?? null,
        fetchedAt: previous?.fetchedAt ?? null,
        online: false,
        error: result.error?.message ?? String(result.error),
        lastErrorAt: now,
        lastSeenAt: previous?.lastSeenAt ?? null,
      };
    }
    changed = true;
  }
  if (changed) {
    writeCache(cache);
  }
}

// 刷新指定节点（ids 为空时刷新全部启用节点），失败写入缓存而不抛出。
export async function refreshNodes(ids = null, { refreshDepth = MAX_NODE_FORWARD_DEPTH } = {}) {
  const config = readConfig();
  let targets = config.nodes;
  if (Array.isArray(ids)) {
    const wanted = new Set(ids);
    for (const id of wanted) {
      if (!config.nodes.some((node) => node.id === id)) {
        throw new HttpError(404, "节点不存在");
      }
    }
    targets = config.nodes.filter((node) => wanted.has(node.id));
  }
  await refreshNodeList(
    targets.filter((node) => node.enabled === true),
    clampForwardDepth(refreshDepth),
  );
}

// 只刷新超过 TTL 的启用节点；离线节点记下 lastErrorAt 后同样受 TTL 约束。
// 链路节点的探测请求进入内存队列并有超时，不会无限阻塞目录与网关。
export async function refreshStaleNodes({ force = false, refreshDepth = MAX_NODE_FORWARD_DEPTH } = {}) {
  const config = readConfig();
  const cache = readCache();
  const now = Date.now();
  const targets = config.nodes.filter((node) => {
    if (node.enabled !== true) {
      return false;
    }
    if (force) {
      return true;
    }
    const entry = cache[node.id];
    const stamp = Math.max(Number(entry?.fetchedAt) || 0, Number(entry?.lastErrorAt) || 0);
    return stamp === 0 || now - stamp >= CACHE_TTL_MS;
  });
  await refreshNodeList(targets, clampForwardDepth(refreshDepth));
}

// 预设合成与当前节点目录使用：返回指定节点最近一次缓存条目。
export function nodeCacheEntry(nodeId) {
  return readCache()[nodeId] ?? null;
}

// 预设合成使用：返回配置节点与各自缓存条目的配对。
export function nodeCatalogEntries() {
  const config = readConfig();
  const cache = readCache();
  return config.nodes.map((node) => ({ node, entry: cache[node.id] ?? null }));
}
