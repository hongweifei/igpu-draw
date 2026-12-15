// 计算节点配置与在线信息缓存。
//
// 节点配置（含网关令牌）和最近一次探测结果都保存在机器设置中，服务重启后
// 继续有效。对外视图绝不返回令牌；刷新失败时保留上次缓存并标记离线。

import { randomUUID } from "node:crypto";
import { HttpError } from "../core/http.mjs";
import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";
import { fetchNodeInfo } from "./client.mjs";

const CONFIG_KEY = "compute-nodes";
const CACHE_KEY = "compute-node-catalog";
const MAX_NODES = 32;
const CACHE_TTL_MS = 20000;
const INFO_TIMEOUT_MS = 5000;

function readConfig() {
  const raw = readMachineSetting(CONFIG_KEY, null);
  const nodes = Array.isArray(raw?.nodes) ? raw.nodes : [];
  return {
    nodes: nodes
      .filter((node) => node !== null && typeof node === "object" && typeof node.id === "string" && node.id !== "")
      .map((node) => ({
        id: node.id,
        name: typeof node.name === "string" ? node.name : node.id,
        baseUrl: typeof node.baseUrl === "string" ? node.baseUrl : "",
        token: typeof node.token === "string" ? node.token : "",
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
    throw new HttpError(400, "请填写节点令牌");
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

// 生成或更新节点配置，返回保存后的配置（含令牌）。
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
  const name = cleanName(body.name);
  const baseUrl = cleanBaseUrl(body.baseUrl);
  const token = cleanToken(body.token, existing === null, existing?.token ?? "");
  const enabled = typeof body.enabled === "boolean" ? body.enabled : (existing?.enabled ?? true);
  let node;
  if (existing === null) {
    let id;
    do {
      id = `node-${randomUUID().slice(0, 8)}`;
    } while (config.nodes.some((item) => item.id === id));
    node = { id, name, baseUrl, token, enabled };
    config.nodes.push(node);
  } else {
    node = { ...existing, name, baseUrl, token, enabled };
    config.nodes[index] = node;
  }
  writeConfig(config);
  if (existing === null || existing.baseUrl !== baseUrl || existing.token !== token) {
    const cache = readCache();
    if (Object.hasOwn(cache, node.id)) {
      delete cache[node.id];
      writeCache(cache);
    }
  }
  return node;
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
async function refreshNodeList(nodes) {
  if (nodes.length === 0) {
    return;
  }
  const results = await Promise.all(nodes.map(async (node) => {
    try {
      const info = await fetchNodeInfo(node, { timeoutMs: INFO_TIMEOUT_MS });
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
      };
    } else {
      cache[result.id] = {
        info: previous?.info ?? null,
        fetchedAt: previous?.fetchedAt ?? null,
        online: false,
        error: result.error?.message ?? String(result.error),
        lastErrorAt: now,
      };
    }
    changed = true;
  }
  if (changed) {
    writeCache(cache);
  }
}

// 刷新指定节点（ids 为空时刷新全部启用节点），失败写入缓存而不抛出。
export async function refreshNodes(ids = null) {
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
  await refreshNodeList(targets.filter((node) => node.enabled === true));
}

// 只刷新超过 TTL 的启用节点；离线节点记下 lastErrorAt 后同样受 TTL 约束。
export async function refreshStaleNodes({ force = false } = {}) {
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
  await refreshNodeList(targets);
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
    label: preset.label ?? preset.id,
    channel: preset.channel ?? "",
    channelLabel: preset.channelLabel ?? preset.channel ?? "",
    referenceLimit: Number(preset.referenceLimit) || 0,
    loraLimit: Number(preset.loraLimit) || 0,
    mask: preset.mask === true,
  };
}

// 管理接口视图：令牌只暴露是否存在；本机节点由提供者模块排在前面。
export function remoteNodeViews() {
  const config = readConfig();
  const cache = readCache();
  return config.nodes.map((node) => {
    const entry = cache[node.id] ?? null;
    const info = entry?.info ?? null;
    return {
      id: node.id,
      local: false,
      name: node.name,
      baseUrl: node.baseUrl,
      enabled: node.enabled === true,
      hasToken: typeof node.token === "string" && node.token !== "",
      status: {
        online: entry?.online === true,
        error: typeof entry?.error === "string" ? entry.error : "",
        fetchedAt: Number.isFinite(entry?.fetchedAt) ? entry.fetchedAt : null,
        lastErrorAt: Number.isFinite(entry?.lastErrorAt) ? entry.lastErrorAt : null,
      },
      node: info?.node ?? null,
      hardware: info?.hardware ?? null,
      presets: Array.isArray(info?.presets) ? info.presets.map(presetSummary) : [],
    };
  });
}

// 测试连接：传入已保存节点 id（令牌留空沿用旧值）或直接传地址与令牌。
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
    name = stored.name;
    baseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim() !== ""
      ? cleanBaseUrl(body.baseUrl)
      : stored.baseUrl;
    const supplied = typeof body.token === "string" ? body.token.trim() : "";
    token = supplied !== "" ? supplied : stored.token;
    if (token === "") {
      throw new HttpError(400, "请填写节点令牌");
    }
  } else {
    baseUrl = cleanBaseUrl(body.baseUrl);
    token = typeof body.token === "string" ? body.token.trim() : "";
    if (token === "") {
      throw new HttpError(400, "请填写节点令牌");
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
