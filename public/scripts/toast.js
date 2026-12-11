// 轻量通知：助手转换、下载与后台操作的结果在当前界面明确提示。

import { el } from "./dom.js";

const MAX_TOASTS = 4;
const DEFAULT_TIMEOUT = 4200;

function dismiss(toast) {
  if (toast.dataset.closing === "true") {
    return;
  }
  toast.dataset.closing = "true";
  toast.classList.remove("visible");
  setTimeout(() => toast.remove(), 180);
}

export function showToast(title, { detail = "", kind = "info", timeout = DEFAULT_TIMEOUT } = {}) {
  if (title === "" || el.toastStack === null) {
    return;
  }
  while (el.toastStack.children.length >= MAX_TOASTS) {
    el.toastStack.firstElementChild.remove();
  }
  const toast = document.createElement("div");
  toast.className = `toast ${kind}`;
  toast.setAttribute("role", kind === "error" ? "alert" : "status");
  const body = document.createElement("div");
  body.className = "toast-body";
  const heading = document.createElement("strong");
  heading.className = "toast-title";
  heading.textContent = title;
  body.append(heading);
  if (detail !== "") {
    const caption = document.createElement("span");
    caption.className = "toast-detail";
    caption.textContent = detail;
    body.append(caption);
  }
  const close = document.createElement("button");
  close.className = "toast-close";
  close.type = "button";
  close.setAttribute("aria-label", "关闭提示");
  close.textContent = "×";
  close.addEventListener("click", () => dismiss(toast));
  toast.append(body, close);
  el.toastStack.append(toast);
  requestAnimationFrame(() => toast.classList.add("visible"));
  if (timeout > 0) {
    setTimeout(() => dismiss(toast), timeout);
  }
}
