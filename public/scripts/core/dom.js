// 页面级 DOM 反馈：状态栏、后端连通状态、资源条、模型提示与文件读取。
//
// 元素引用集中在 elements.js；本模块保留核心导出供其他功能目录共用。

import { el } from "./elements.js";
import { scopeStorageKey } from "./scope.js";

const STATUS_KEY = "igpu-draw-status";

export { el } from "./elements.js";

export function setStatus(text, detail = "") {
  el.footerStatus.textContent = text;
  el.footerDetail.textContent = detail;
  try {
    localStorage.setItem(scopeStorageKey(STATUS_KEY), JSON.stringify({ text, detail, at: Date.now() }));
  } catch {
    // 本地存储不可用时只保留当前会话内的状态。
  }
}

export function readPersistedStatus() {
  try {
    const raw = localStorage.getItem(scopeStorageKey(STATUS_KEY));
    if (raw === null) {
      return null;
    }
    const value = JSON.parse(raw);
    if (value === null || typeof value !== "object" || typeof value.text !== "string") {
      return null;
    }
    return { text: value.text, detail: typeof value.detail === "string" ? value.detail : "" };
  } catch {
    return null;
  }
}

export function restoreStatus(value) {
  if (value === null || value === undefined || value.text === "" || value.text.startsWith("正在")) {
    return false;
  }
  el.footerStatus.textContent = value.text;
  el.footerDetail.textContent = value.detail;
  return true;
}

export function setService(online, text) {
  el.serviceStatus.classList.toggle("online", online);
  el.serviceStatus.classList.toggle("offline", !online);
  el.serviceText.textContent = text;
}

export function setBar(element, ratio) {
  const percent = Math.min(100, Math.max(0, ratio * 100));
  element.style.width = `${percent.toFixed(1)}%`;
  element.classList.toggle("warn", percent >= 80 && percent < 92);
  element.classList.toggle("danger", percent >= 92);
}

export function showNotice(text, kind = "info") {
  el.modelNotice.hidden = text === "";
  el.modelNotice.textContent = text;
  el.modelNotice.classList.toggle("warn", kind === "warn");
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}
