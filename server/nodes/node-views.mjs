// 计算节点管理视图与连接测试：管理员查看节点状态、读取令牌与检查连接。

import { HttpError } from "../core/http.mjs";
import { fetchNodeInfo } from "./client.mjs";
import { NODE_INFO_TIMEOUT_MS } from "./catalog-cache.mjs";
import { readCache, readConfig } from "./config-store.mjs";
import { cleanBaseUrl, nodeConfig } from "./registry.mjs";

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
    const info = await fetchNodeInfo({ name, baseUrl, token }, { timeoutMs: NODE_INFO_TIMEOUT_MS });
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
