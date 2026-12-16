// Civitai 站点共用的会话偏好：令牌、镜像、代理、内容分级与预览模式。

import { MIRROR_KEY, PREVIEW_KEY, PROXY_KEY, TOKEN_KEY, readSession, writeSession } from "./common.js";

const CONTENT_VALUES = ["sfw", "all", "nsfw"];

// 两个站点共用同一组会话键，但各有一套控件与状态；由站点传入元素与状态读写。
export function createSitePreferences({
  tokenInput,
  tokenToggle,
  mirror,
  proxy,
  content,
  contentKey,
  preview,
  getPreviewMode,
  setPreviewMode,
  resetTokenVisibilityOnClear = false,
}) {
  let tokenVisible = false;

  function token() {
    return tokenInput.value.trim();
  }

  function authHeaders() {
    const value = token();
    return value === "" ? {} : { Authorization: `Bearer ${value}` };
  }

  function saveToken() {
    writeSession(TOKEN_KEY, token());
  }

  function restoreToken() {
    tokenInput.value = readSession(TOKEN_KEY) ?? "";
  }

  function applyTokenVisibility() {
    tokenInput.type = tokenVisible ? "text" : "password";
    tokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
    tokenToggle.setAttribute("aria-pressed", String(tokenVisible));
  }

  function toggleToken() {
    tokenVisible = !tokenVisible;
    applyTokenVisibility();
  }

  function clearToken() {
    tokenInput.value = "";
    writeSession(TOKEN_KEY, null);
    if (resetTokenVisibilityOnClear) {
      tokenVisible = false;
      applyTokenVisibility();
    }
    tokenInput.focus();
  }

  function restorePreferences({ includeToken = false } = {}) {
    if (includeToken) {
      restoreToken();
    }
    mirror.checked = readSession(MIRROR_KEY) === "true";
    const proxyValue = readSession(PROXY_KEY);
    proxy.checked = proxyValue === null ? true : proxyValue === "true";
    const contentValue = readSession(contentKey);
    content.value = CONTENT_VALUES.includes(contentValue) ? contentValue : "sfw";
    setPreviewMode(readSession(PREVIEW_KEY) === "direct" ? "direct" : "manual");
    preview.value = getPreviewMode();
    applyTokenVisibility();
  }

  function saveMirror() {
    writeSession(MIRROR_KEY, mirror.checked ? "true" : "false");
  }

  function saveProxy() {
    writeSession(PROXY_KEY, proxy.checked ? "true" : "false");
  }

  function saveContent() {
    writeSession(contentKey, content.value);
  }

  function savePreviewMode() {
    setPreviewMode(preview.value === "direct" ? "direct" : "manual");
    writeSession(PREVIEW_KEY, getPreviewMode());
  }

  return {
    token,
    authHeaders,
    saveToken,
    restoreToken,
    toggleToken,
    clearToken,
    restorePreferences,
    saveMirror,
    saveProxy,
    saveContent,
    savePreviewMode,
  };
}
