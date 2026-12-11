// 站点共用：会话存储、数量格式化与加载骨架。

import { create } from "../ui.js";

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

export function showSiteSkeletons(container, count = 6) {
  container.setAttribute("aria-busy", "true");
  container.innerHTML = "";
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < count; index += 1) {
    const card = create("article", "site-card site-skeleton");
    card.setAttribute("aria-hidden", "true");
    const preview = create("div", "site-preview");
    const body = create("div", "site-body");
    body.append(
      create("span", "skeleton-line skeleton-title"),
      create("span", "skeleton-line skeleton-meta"),
      create("span", "skeleton-line skeleton-copy"),
      create("span", "skeleton-line skeleton-copy skeleton-short"),
      create("span", "skeleton-line skeleton-action"),
    );
    card.append(preview, body);
    fragment.append(card);
  }
  container.append(fragment);
}

export function clearSiteSkeletons(container) {
  container.removeAttribute("aria-busy");
}

export function siteError(message) {
  return create("p", "site-empty", message);
}
