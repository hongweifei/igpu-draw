// 计算节点配置：直连地址与节点服务令牌，或链路节点的令牌与摘要。
//
// 节点配置保存在机器设置中；管理员视图可以查看和复制节点令牌，节点授权由
// grants.mjs 维护。配置与缓存的原语在 config-store.mjs。

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { HttpError } from "../core/http.mjs";
import { clearNodeGrants } from "./grants.mjs";
import { markLinkOffline } from "./catalog-cache.mjs";
import { readCache, readConfig, writeCache, writeConfig } from "./config-store.mjs";

const MAX_NODES = 32;
const LINK_TOKEN_PREFIX = "igpu_link_";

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

export function cleanBaseUrl(value) {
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
