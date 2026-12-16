// 计算节点配置与在线信息缓存。
//
// 节点配置包含直连地址与节点服务令牌，或链路节点的令牌与摘要；最近一次
// 探测结果都保存在机器设置中，服务重启后继续有效。管理员视图可以查看和
// 复制节点令牌，节点授权由 grants.mjs 维护。

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { HttpError } from "../core/http.mjs";
import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";
import { clearNodeGrants } from "./grants.mjs";
import { fetchNodeInfo } from "./client.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";

const CONFIG_KEY = "compute-nodes";
const CACHE_KEY = "compute-node-catalog";
const MAX_NODES = 32;
const CACHE_TTL_MS = 20000;
const INFO_TIMEOUT_MS = 5000;
const LINK_TOKEN_PREFIX = "igpu_link_";
const LINK_SEEN_WRITE_MS = 5000;

function linkTokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function createLinkToken() {
  return `${LINK_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

function sameLinkHash(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) {
    return false;
  }
  try {
    return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
  } catch {
    return false;
  }
}

function readConfig() {
  const raw = readMachineSetting(CONFIG_KEY, null);
  const nodes = Array.isArray(raw?.nodes) ? raw.nodes : [];
  return {
    nodes: nodes
      .filter((node) => node !== null && typeof node === "object" && typeof node.id === "string" && node.id !== "")
      .map((node) => ({
        id: node.id,
        name: typeof node.name === "string" ? node.name : node.id,
        transport: node.transport === "link" ? "link" : "direct",
        baseUrl: typeof node.baseUrl === "string" ? node.baseUrl : "",
        token: typeof node.token === "string" ? node.token : "",
        linkToken: typeof node.linkToken === "string" ? node.linkToken : "",
        linkTokenHash: typeof node.linkTokenHash === "string" ? node.linkTokenHash : "",
        enabled: node.enabled !== false,
      })),
  };
}

function writeConfig(config) {
  writeMachineSetting(CONFIG_KEY, { nodes: config.nodes });
}

function readCache() {
  const raw = readMachineSetting(CACHE_KEY, null);
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function writeCache(cache) {
  writeMachineSetting(CACHE_KEY, cache);
}

function cleanName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (name === "") {
    throw new HttpError(400, "请填写节点名称");
  }
  if (name.length > 80) {
    throw new HttpError(400, "节点名称不能超过 80 个字符");
  }
  return name;
}

function cleanBaseUrl(value) {
  const text = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
  if (text === "") {
    throw new HttpError(400, "请填写节点地址");
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, "节点地址不是合法的 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HttpError(400, "节点地址只支持 http 或 https");
  }
  if (url.hostname === "") {
    throw new HttpError(400, "节点地址缺少主机名");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new HttpError(400, "节点地址不能包含查询参数或锚点");
  }
  return text;
}

function cleanToken(value, required, previous = "") {
  const token = typeof value === "string" ? value.trim() : "";
  if (token !== "") {
    return token;
  }
  if (required) {
    throw new HttpError(400, "请填写节点服务令牌");
  }
  return previous;
}

// 读取节点配置（含令牌），仅供服务端内部调用。
export function nodeConfigs() {
  return readConfig().nodes;
}

export function nodeConfig(id) {
  return readConfig().nodes.find((node) => node.id === id) ?? null;
}

// 生成或更新节点配置；链路节点同时生成连接令牌和摘要。
export function saveNode(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "请求参数格式不正确");
  }
  const config = readConfig();
  const wantedId = typeof body.id === "string" ? body.id.trim() : "";
  if (wantedId === "local") {
    throw new HttpError(400, "本机节点不能修改");
  }
  const index = wantedId === "" ? -1 : config.nodes.findIndex((node) => node.id === wantedId);
  if (wantedId !== "" && index === -1) {
    throw new HttpError(404, "节点不存在");
  }
  const existing = index >= 0 ? config.nodes[index] : null;
  if (existing === null && config.nodes.length >= MAX_NODES) {
    throw new HttpError(400, `最多配置 ${MAX_NODES} 个计算节点`);
  }
  const requested = body.transport === undefined ? (existing?.transport ?? "direct") : body.transport;
  if (requested !== "direct" && requested !== "link") {
    throw new HttpError(400, "节点传输方式需要是 direct 或 link");
  }
  const transport = requested;
  const name = cleanName(body.name);
  const enabled = typeof body.enabled === "boolean" ? body.enabled : (existing?.enabled ?? true);
  let baseUrl = "";
  let token = existing?.token ?? "";
  let nextLinkHash = "";
  let nextLinkToken = "";
  let linkToken = null;
  if (transport === "link") {
    if (existing === null || existing.transport !== "link" || existing.linkTokenHash === "") {
      linkToken = createLinkToken();
      nextLinkHash = linkTokenHash(linkToken);
      nextLinkToken = linkToken;
    } else {
      nextLinkHash = existing.linkTokenHash;
      nextLinkToken = existing.linkToken ?? "";
    }
  } else {
    baseUrl = cleanBaseUrl(body.baseUrl ?? existing?.baseUrl);
    token = cleanToken(body.token, token === "", token);
  }
  let node;
  if (existing === null) {
    let id;
    do {
      id = `node-${randomUUID().slice(0, 8)}`;
    } while (config.nodes.some((item) => item.id === id));
    node = { id, name, transport, baseUrl, token, linkToken: nextLinkToken, linkTokenHash: nextLinkHash, enabled };
    config.nodes.push(node);
  } else {
    node = { ...existing, name, transport, baseUrl, token, linkToken: nextLinkToken, linkTokenHash: nextLinkHash, enabled };
    config.nodes[index] = node;
  }
  writeConfig(config);
  if (
    existing === null
    || existing.transport !== transport
    || existing.baseUrl !== baseUrl
    || existing.token !== token
    || existing.linkToken !== nextLinkToken
    || existing.linkTokenHash !== nextLinkHash
  ) {
    const cache = readCache();
    if (Object.hasOwn(cache, node.id)) {
      delete cache[node.id];
      writeCache(cache);
    }
  }
  return { node, linkToken };
}

// 轮换链路令牌；旧令牌立即失效，缓存信息保留但标记离线。
export function rotateLinkToken(id) {
  const nodeId = typeof id === "string" ? id.trim() : "";
  if (nodeId === "") {
    throw new HttpError(400, "缺少节点标识");
  }
  const config = readConfig();
  const index = config.nodes.findIndex((node) => node.id === nodeId);
  if (index === -1) {
    throw new HttpError(404, "节点不存在");
  }
  const existing = config.nodes[index];
  if (existing.transport !== "link") {
    throw new HttpError(400, "只有链路节点可以轮换链路令牌");
  }
  const linkToken = createLinkToken();
  const node = { ...existing, linkToken, linkTokenHash: linkTokenHash(linkToken) };
  config.nodes[index] = node;
  writeConfig(config);
  markLinkOffline(nodeId, "链路令牌已轮换，等待节点重新连接");
  return { node, linkToken };
}

// 链路令牌反查启用或停用的链路节点；无效令牌返回 null。
export function linkNodeFromToken(token) {
  if (typeof token !== "string" || !token.startsWith(LINK_TOKEN_PREFIX)) {
    return null;
  }
  const hash = linkTokenHash(token);
  return readConfig().nodes.find(
    (node) => node.transport === "link" && sameLinkHash(node.linkTokenHash, hash),
  ) ?? null;
}

function updateCacheEntry(nodeId, operation) {
  const cache = readCache();
  const previous = cache[nodeId] ?? null;
  cache[nodeId] = operation(previous);
  writeCache(cache);
}

// 节点每次轮询都刷新在线状态与最后可见时间；已在线时最多每 5 秒落盘一次，
// 避免默认 200ms 轮询造成持续的 SQLite 写入。
export function markNodeSeen(nodeId) {
  const node = nodeConfig(nodeId);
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

export function deleteNode(id) {
  const nodeId = typeof id === "string" ? id.trim() : "";
  if (nodeId === "") {
    throw new HttpError(400, "缺少节点标识");
  }
  if (nodeId === "local") {
    throw new HttpError(400, "本机节点不能删除");
  }
  const config = readConfig();
  const index = config.nodes.findIndex((node) => node.id === nodeId);
  if (index === -1) {
    throw new HttpError(404, "节点不存在");
  }
  config.nodes.splice(index, 1);
  writeConfig(config);
  clearNodeGrants(nodeId);
  const cache = readCache();
  if (Object.hasOwn(cache, nodeId)) {
    delete cache[nodeId];
    writeCache(cache);
  }
  return nodeId;
}

// 指定节点且必须处于启用状态，供生成后端与 LoRA 代理使用。
export function requireEnabledNode(id) {
  const node = nodeConfig(id);
  if (node === null) {
    throw new HttpError(404, "计算节点不存在");
  }
  if (node.enabled !== true) {
    throw new HttpError(400, `计算节点 ${node.name} 已停用`);
  }
  return node;
}

// 刷新结果落盘：成功覆盖信息，失败保留旧信息并记录错误时间。
async function refreshNodeList(nodes, refreshDepth = MAX_NODE_FORWARD_DEPTH) {
  if (nodes.length === 0) {
    return;
  }
  const results = await Promise.all(nodes.map(async (node) => {
    try {
      const info = await fetchNodeInfo(node, {
        timeoutMs: INFO_TIMEOUT_MS,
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

export function presetSummary(preset) {
  return {
    id: preset.id,
    forwardDepth: Number.isInteger(preset.forwardDepth) && preset.forwardDepth > 0
      ? preset.forwardDepth
      : 0,
    label: preset.label ?? preset.id,
    channel: preset.channel ?? "",
    channelLabel: preset.channelLabel ?? preset.channel ?? "",
    referenceLimit: Number(preset.referenceLimit) || 0,
    loraLimit: Number(preset.loraLimit) || 0,
    mask: preset.mask === true,
  };
}

// 管理接口视图：默认只暴露令牌是否存在；管理员接口可读取直连节点服务令牌用于查看与更换。
// 反向连接令牌只在生成或轮换时显示一次，不保存可读值。
export function remoteNodeViews({ includeToken = false } = {}) {
  const config = readConfig();
  const cache = readCache();
  return config.nodes.map((node) => {
    const entry = cache[node.id] ?? null;
    const info = entry?.info ?? null;
    return {
      id: node.id,
      local: false,
      name: node.name,
      transport: node.transport,
      baseUrl: node.baseUrl,
      enabled: node.enabled === true,
      hasToken: node.transport === "link"
        ? node.linkTokenHash !== ""
        : typeof node.token === "string" && node.token !== "",
      ...(includeToken
        ? {
          token: typeof (node.transport === "link" ? node.linkToken : node.token) === "string"
            ? (node.transport === "link" ? node.linkToken : node.token)
            : "",
        }
        : {}),
      status: {
        online: entry?.online === true,
        error: typeof entry?.error === "string" ? entry.error : "",
        fetchedAt: Number.isFinite(entry?.fetchedAt) ? entry.fetchedAt : null,
        lastErrorAt: Number.isFinite(entry?.lastErrorAt) ? entry.lastErrorAt : null,
        lastSeenAt: Number.isFinite(entry?.lastSeenAt) ? entry.lastSeenAt : null,
      },
      node: info?.node ?? null,
      hardware: info?.hardware ?? null,
      presets: Array.isArray(info?.presets) ? info.presets.map(presetSummary) : [],
    };
  });
}

// 测试连接：直连节点实际请求；链路节点只返回当前轮询与缓存状态。
export async function testNode(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "请求参数格式不正确");
  }
  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (id === "local") {
    throw new HttpError(400, "本机节点无需测试连接");
  }
  let name = "计算节点";
  let baseUrl;
  let token;
  if (id !== "") {
    const stored = nodeConfig(id);
    if (stored === null) {
      throw new HttpError(400, "节点不存在");
    }
    if (stored.transport === "link") {
      const entry = readCache()[stored.id] ?? null;
      const info = entry?.info ?? null;
      return {
        ok: entry?.online === true,
        transport: "link",
        node: info?.node ?? null,
        hardware: info?.hardware ?? null,
        presetCount: Array.isArray(info?.presets) ? info.presets.length : 0,
        status: {
          online: entry?.online === true,
          error: typeof entry?.error === "string" ? entry.error : "",
          fetchedAt: Number.isFinite(entry?.fetchedAt) ? entry.fetchedAt : null,
          lastErrorAt: Number.isFinite(entry?.lastErrorAt) ? entry.lastErrorAt : null,
          lastSeenAt: Number.isFinite(entry?.lastSeenAt) ? entry.lastSeenAt : null,
        },
      };
    }
    name = stored.name;
    baseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim() !== ""
      ? cleanBaseUrl(body.baseUrl)
      : stored.baseUrl;
    const supplied = typeof body.token === "string" ? body.token.trim() : "";
    token = supplied !== "" ? supplied : stored.token;
    if (token === "") {
      throw new HttpError(400, "请填写节点服务令牌");
    }
  } else {
    if (body.transport === "link") {
      throw new HttpError(400, "链路节点需要通过已保存节点查看连接状态");
    }
    baseUrl = cleanBaseUrl(body.baseUrl);
    token = typeof body.token === "string" ? body.token.trim() : "";
    if (token === "") {
      throw new HttpError(400, "请填写节点服务令牌");
    }
  }
  try {
    const info = await fetchNodeInfo({ name, baseUrl, token }, { timeoutMs: INFO_TIMEOUT_MS });
    return {
      ok: true,
      node: info.node,
      hardware: info.hardware ?? null,
      presetCount: Array.isArray(info.presets) ? info.presets.length : 0,
    };
  } catch (error) {
    throw new HttpError(502, error.message);
  }
}
