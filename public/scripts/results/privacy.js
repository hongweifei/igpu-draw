// 生成结果的 NSFW 显示偏好与私密空间锁定。
//
// NSFW 显示模式保存在本地；手动模式下每个结果需要单独确认一次。
// 私密空间 PIN 只做本机界面锁定，结果文件仍保存在本地结果目录。

import { scopeStorageKey } from "../core/scope.js";

const MODE_KEY = "igpu-draw-result-nsfw-mode";
const PIN_KEY = "igpu-draw-private-pin";
const revealed = new Set();
let mode = localStorage.getItem(scopeStorageKey(MODE_KEY)) === "direct" ? "direct" : "manual";
let unlocked = false;

export function nsfwMode() {
  return mode;
}

export function setNsfwMode(value) {
  mode = value === "direct" ? "direct" : "manual";
  localStorage.setItem(scopeStorageKey(MODE_KEY), mode);
  document.dispatchEvent(new CustomEvent("nsfw-mode-change", { detail: mode }));
}

export function isNsfwHidden(result) {
  return result?.nsfw === true && mode === "manual" && !revealed.has(result.id);
}

export function revealNsfw(resultId) {
  revealed.add(resultId);
  document.dispatchEvent(new CustomEvent("nsfw-revealed", { detail: resultId }));
}

export function privateUnlocked() {
  return unlocked;
}

export function setPrivateUnlocked(value) {
  unlocked = value === true;
}

export function hasPrivatePin() {
  return localStorage.getItem(scopeStorageKey(PIN_KEY)) !== null;
}

async function digest(pin) {
  const bytes = new TextEncoder().encode(pin);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function setPrivatePin(pin) {
  const value = String(pin);
  if (value.length < 4) {
    throw new Error("PIN 至少需要 4 位");
  }
  localStorage.setItem(scopeStorageKey(PIN_KEY), await digest(value));
}

export async function verifyPrivatePin(pin) {
  const stored = localStorage.getItem(scopeStorageKey(PIN_KEY));
  if (stored === null) {
    return false;
  }
  return stored === await digest(String(pin));
}
