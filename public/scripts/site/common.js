// 站点共用：会话存储键、会话读写与数量格式化。

export const TOKEN_KEY = "igpu-draw-civitai-token";
export const MIRROR_KEY = "igpu-draw-civitai-mirror";
export const PROXY_KEY = "igpu-draw-civitai-proxy";
export const PREVIEW_KEY = "igpu-draw-civitai-preview";

export function readSession(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSession(key, value) {
  try {
    if (value === null || value === "") {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, value);
    }
  } catch {
    // 浏览器禁用会话存储时，只保留当前输入框内容。
  }
}

export function formatBytes(sizeKB) {
  if (typeof sizeKB !== "number" || sizeKB <= 0) {
    return "";
  }
  if (sizeKB < 1024) {
    return `${Math.round(sizeKB)} KB`;
  }
  if (sizeKB < 1024 * 1024) {
    return `${(sizeKB / 1024).toFixed(1)} MB`;
  }
  return `${(sizeKB / (1024 * 1024)).toFixed(2)} GB`;
}

export function formatCount(value) {
  const number = Number(value) || 0;
  if (number >= 1000000) {
    return `${(number / 1000000).toFixed(1)}M`;
  }
  if (number >= 1000) {
    return `${(number / 1000).toFixed(1)}K`;
  }
  return String(number);
}
