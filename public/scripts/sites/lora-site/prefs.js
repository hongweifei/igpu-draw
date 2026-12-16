// 会话令牌、镜像/代理/内容/预览偏好与对应控件状态。
import { el } from "../../core/dom.js";
import {
  MIRROR_KEY,
  PREVIEW_KEY,
  PROXY_KEY,
  TOKEN_KEY,
  readSession,
  writeSession,
} from "../common.js";
import { applyPreview } from "./entry.js";
import { cards, previewMode, setPreviewMode } from "./state.js";

const CONTENT_KEY = "igpu-draw-civitai-content";
let tokenVisible = false;

export function saveToken() {

  writeSession(TOKEN_KEY, el.loraSiteToken.value.trim());
}

export function restoreToken() {
  const token = readSession(TOKEN_KEY);
  el.loraSiteToken.value = token ?? "";
}

export function clearToken() {
  el.loraSiteToken.value = "";
  writeSession(TOKEN_KEY, null);
  tokenVisible = false;
  el.loraSiteToken.type = "password";
  el.loraSiteTokenToggle.textContent = "显示";
  el.loraSiteTokenToggle.setAttribute("aria-pressed", "false");
  el.loraSiteToken.focus();
}

export function toggleToken() {
  tokenVisible = !tokenVisible;
  el.loraSiteToken.type = tokenVisible ? "text" : "password";
  el.loraSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
  el.loraSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
}

export function restorePreferences() {
  el.loraSiteMirror.checked = readSession(MIRROR_KEY) === "true";
  const proxy = readSession(PROXY_KEY);
  el.loraSiteProxy.checked = proxy === null ? true : proxy === "true";
  const content = readSession(CONTENT_KEY);
  el.loraSiteContent.value = ["sfw", "all", "nsfw"].includes(content) ? content : "sfw";
  setPreviewMode(readSession(PREVIEW_KEY) === "direct" ? "direct" : "manual");
  el.loraSitePreview.value = previewMode;

}

export function saveMirror() {
  writeSession(MIRROR_KEY, el.loraSiteMirror.checked ? "true" : "false");
}

export function saveProxy() {
  writeSession(PROXY_KEY, el.loraSiteProxy.checked ? "true" : "false");
}

export function saveContent() {
  writeSession(CONTENT_KEY, el.loraSiteContent.value);
}

export function savePreviewMode() {
  setPreviewMode(el.loraSitePreview.value === "direct" ? "direct" : "manual");
  writeSession(PREVIEW_KEY, previewMode);

  for (const entry of cards) {
    applyPreview(entry);
  }
}
