// 计算节点配置与在线信息缓存的原语：机器设置中的读取、写入与规整。
//
// 节点配置包含直连地址与节点服务令牌，或链路节点的令牌与摘要；缓存保存最近
// 一次探测结果。领域规则由 registry.mjs 与 catalog-cache.mjs 承担。

import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";

export const CONFIG_KEY = "compute-nodes";
export const CACHE_KEY = "compute-node-catalog";

export function readConfig() {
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

export function writeConfig(config) {
  writeMachineSetting(CONFIG_KEY, { nodes: config.nodes });
}

export function readCache() {
  const raw = readMachineSetting(CACHE_KEY, null);
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export function writeCache(cache) {
  writeMachineSetting(CACHE_KEY, cache);
}
