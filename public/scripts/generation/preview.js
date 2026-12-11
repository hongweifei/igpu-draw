// 生成中的实时预览：等待首帧、替换中间帧、放大查看与结束时清理。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";

export function channelSupportsPreview(channel) {
  return state.catalog.channels.find((item) => item.id === channel)?.preview === true;
}

function previewEnabled() {
  return el.previewEnabled.checked === true;
}

export function beginPreview(channel) {
  hidePreview();
  if (!previewEnabled() || !channelSupportsPreview(channel)) {
    return;
  }
  el.previewPane.hidden = false;
  el.previewImage.hidden = true;
  el.previewWait.hidden = false;
  el.previewWaitText.textContent = "等待首帧";
  el.previewMeta.textContent = "等待首帧";
  el.previewExpand.hidden = true;
}

export function showPreview(job) {
  if (!previewEnabled() || !channelSupportsPreview(job.backend)) {
    return;
  }
  if (typeof job.preview !== "string" || job.preview === "") {
    return;
  }
  const mime = typeof job.previewMime === "string" ? job.previewMime : "image/png";
  el.previewPane.hidden = false;
  el.previewImage.src = `data:${mime};base64,${job.preview}`;
  el.previewImage.alt = `实时预览 · ${job.backend}`;
  el.previewImage.hidden = false;
  el.previewWait.hidden = true;
  el.previewExpand.hidden = false;
  el.previewMeta.textContent = "解码中";
}

export function hidePreview() {
  el.previewPane.hidden = true;
  el.previewPane.classList.remove("expanded");
  el.previewExpand.hidden = true;
  el.previewExpand.textContent = "放大";
  el.previewExpand.setAttribute("aria-pressed", "false");
  el.previewImage.hidden = true;
  el.previewImage.onload = null;
  el.previewImage.removeAttribute("src");
  el.previewWait.hidden = true;
  el.previewMeta.textContent = "";
}

function togglePreviewSize() {
  if (el.previewPane.hidden || el.previewImage.hidden) {
    return;
  }
  const expanded = el.previewPane.classList.toggle("expanded");
  el.previewExpand.textContent = expanded ? "收起" : "放大";
  el.previewExpand.setAttribute("aria-pressed", String(expanded));
}

export function startPreview() {
  el.previewImage.addEventListener("load", () => {
    if (el.previewPane.hidden || el.previewImage.hidden) {
      return;
    }
    el.previewMeta.textContent = `${el.previewImage.naturalWidth} × ${el.previewImage.naturalHeight}`;
  });
  el.previewExpand.addEventListener("click", togglePreviewSize);
  el.previewImage.addEventListener("click", togglePreviewSize);
  el.previewEnabled.addEventListener("change", () => {
    if (!el.previewEnabled.checked) {
      hidePreview();
    }
  });
}
