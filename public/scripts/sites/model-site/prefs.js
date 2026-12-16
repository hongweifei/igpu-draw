// 模型站点会话令牌、镜像/代理/内容/预览偏好与对应控件状态。
import { el } from "../../core/dom.js";
import {
  MIRROR_KEY,
  PREVIEW_KEY,
  PROXY_KEY,
  TOKEN_KEY,
  readSession,
  writeSession,
} from "../common.js";
import { showPreview } from "./cards.js";
import { cards, previewMode, setPreviewMode } from "./state.js";

const CONTENT_KEY = "igpu-draw-model-site-content";
let tokenVisible = false;

export function token() {
  return el.modelSiteToken.value.trim();
}

export function saveToken() {
  writeSession(TOKEN_KEY, token());
}

export function restorePreferences() {
  el.modelSiteToken.value = readSession(TOKEN_KEY) ?? "";
  el.modelSiteMirror.checked = readSession(MIRROR_KEY) === "true";
  el.modelSiteProxy.checked = readSession(PROXY_KEY) !== "false";
  const content = readSession(CONTENT_KEY);
  el.modelSiteContent.value = ["sfw", "all", "nsfw"].includes(content) ? content : "sfw";
  setPreviewMode(readSession(PREVIEW_KEY) === "direct" ? "direct" : "manual");
  el.modelSitePreview.value = previewMode;
  el.modelSiteToken.type = tokenVisible ? "text" : "password";
  el.modelSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
  el.modelSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
}

export function authHeaders() {
  const value = token();
  return value === "" ? {} : { Authorization: `Bearer ${value}` };
}

export function saveMirror() {
  writeSession(MIRROR_KEY, el.modelSiteMirror.checked ? "true" : "false");
}

export function saveProxy() {
  writeSession(PROXY_KEY, el.modelSiteProxy.checked ? "true" : "false");
}

export function saveContent() {
  writeSession(CONTENT_KEY, el.modelSiteContent.value);
}

export function savePreviewMode() {
  setPreviewMode(el.modelSitePreview.value === "direct" ? "direct" : "manual");
  writeSession(PREVIEW_KEY, previewMode);
  for (const entry of cards) {
    showPreview(entry);
  }
}

export function toggleToken() {
  tokenVisible = !tokenVisible;
  el.modelSiteToken.type = tokenVisible ? "text" : "password";
  el.modelSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
  el.modelSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
}

export function clearToken() {
  el.modelSiteToken.value = "";
  writeSession(TOKEN_KEY, null);
  el.modelSiteToken.focus();
}
