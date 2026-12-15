// Hugging Face 访问令牌：只发送到官方端点或管理员配置的端点。
//
// 受限模型需要用户先在模型页面接受许可，并使用有下载权限的令牌；
// 公共镜像不能访问受限文件，因此令牌不会发送到公共镜像。

import { runtimeSettings } from "./runtime-settings.mjs";

const OFFICIAL_HOSTS = new Set(["huggingface.co", "www.huggingface.co", "hf.co"]);
const PUBLIC_MIRROR_HOSTS = new Set(["hf-mirror.com", "hf-mirror.net"]);

function hostOf(value) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function configuredHost(network, key) {
  const value = typeof network?.[key] === "string" ? network[key].trim() : "";
  return value === "" ? "" : hostOf(value);
}

function knownHosts(network) {
  const hosts = new Set(OFFICIAL_HOSTS);
  for (const key of ["hfEndpoint", "hfMirror"]) {
    const host = configuredHost(network, key);
    if (host !== "") {
      hosts.add(host);
    }
  }
  for (const host of PUBLIC_MIRROR_HOSTS) {
    hosts.add(host);
  }
  return hosts;
}

// 令牌只用于官方域名与管理员配置的端点；公共镜像不接收令牌。
export function huggingFaceRequestHeaders(network, url) {
  const token = typeof network?.hfToken === "string" ? network.hfToken.trim() : "";
  const host = hostOf(url);
  if (token === "" || host === "") {
    return {};
  }
  const allowed = new Set(OFFICIAL_HOSTS);
  const endpoint = configuredHost(network, "hfEndpoint");
  if (endpoint !== "" && !PUBLIC_MIRROR_HOSTS.has(endpoint)) {
    allowed.add(endpoint);
  }
  return allowed.has(host) ? { Authorization: `Bearer ${token}` } : {};
}

export function huggingFaceAccessHint(network, url, status) {
  if (status !== 401 && status !== 403) {
    return "";
  }
  const host = hostOf(url);
  if (host === "" || !knownHosts(network).has(host)) {
    return "";
  }
  return " 该模型可能受 Hugging Face 访问限制：请先在模型页面接受许可，并在当前下载节点的本机运行设置中填写有下载权限的 Hugging Face 令牌；受限模型不能通过公共镜像下载。";
}

export function huggingFaceHeadersForUrl(url) {
  return huggingFaceRequestHeaders(runtimeSettings().network, url);
}

export function huggingFaceAccessHintForUrl(url, status) {
  return huggingFaceAccessHint(runtimeSettings().network, url, status);
}
