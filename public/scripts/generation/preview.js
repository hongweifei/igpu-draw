// 生成中的实时预览：把中间帧交给创作画布直接显示。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";

let active = false;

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
  active = true;
  document.body.classList.add("preview-active");
  document.dispatchEvent(new CustomEvent("preview-begin", { detail: { channel } }));
}

export function showPreview(job) {
  if (!active || !previewEnabled() || !channelSupportsPreview(job.backend)) {
    return;
  }
  if (!Array.isArray(job.previews) || job.previews.length === 0) {
    return;
  }
  for (const frame of job.previews) {
    if (frame === null || typeof frame !== "object" || typeof frame.data !== "string" || frame.data === "") {
      continue;
    }
    const mime = typeof frame.mime === "string" && frame.mime !== "" ? frame.mime : "image/png";
    document.dispatchEvent(new CustomEvent("preview-frame", {
      detail: {
        src: `data:${mime};base64,${frame.data}`,
        id: typeof job.id === "string" ? job.id : null,
        nsfw: job.nsfw === true,
      },
    }));
  }
}

export function hidePreview() {
  if (!active) {
    return;
  }
  active = false;
  document.body.classList.remove("preview-active");
  document.dispatchEvent(new CustomEvent("preview-end"));
}

export function startPreview() {
  el.previewEnabled.addEventListener("change", () => {
    if (!el.previewEnabled.checked) {
      hidePreview();
    }
  });
}
