// 多参考图：添加、排序、移除、尺寸匹配，以及供请求使用的 base64 列表。
//
// 第一张参考图是图生图底图。参考图在请求前统一限制长边并缓存编码结果，
// 避免把手机原图或截图原样送进推理后端。

import { syncChannel, syncUi } from "./catalog.js";
import { writeSettings } from "../core/settings.js";
import { blobToBase64, el, setStatus } from "../core/dom.js";
import { create } from "../core/ui.js";
import { resetMask } from "./mask.js";
import { currentPreset, state } from "../core/store.js";

const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;
const MAX_REFERENCE_EDGE = 2048;
const DEFAULT_REFERENCE_LIMIT = 10;
const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

let draggedReferenceIndex = null;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function referenceLimit() {
  const preset = currentPreset();
  return preset === null ? DEFAULT_REFERENCE_LIMIT : preset.referenceLimit;
}

function revokeReference(item) {
  if (item.url.startsWith("blob:")) {
    URL.revokeObjectURL(item.url);
  }
}

// 参考图全部移除后回到文生图；必须依赖参考图的模型保持图生图并提示。
function settleModeAfterReferences() {
  const preset = currentPreset();
  if (state.references.length > 0) {
    return;
  }
  const next = preset?.requiresReference === true ? "edits" : "generations";
  if (state.mode !== next) {
    state.mode = next;
    writeSettings();
  }
}

export function addReferences(files) {
  const preset = currentPreset();
  const limit = referenceLimit();
  if (limit === 0) {
    setStatus("当前模型不支持参考图", preset?.label ?? "请先选择支持图生图的模型");
    return;
  }
  const room = Math.max(0, limit - state.references.length);
  if (room === 0) {
    setStatus("参考图数量已满", `当前模型最多接收 ${limit} 张参考图`);
    return;
  }

  let rejectedType = 0;
  let rejectedSize = 0;
  let rejectedLimit = 0;
  const accepted = [];
  for (const file of files) {
    if (!ACCEPTED_TYPES.has(file.type)) {
      rejectedType += 1;
      continue;
    }
    if (file.size > MAX_REFERENCE_BYTES) {
      rejectedSize += 1;
      continue;
    }
    if (accepted.length >= room) {
      rejectedLimit += 1;
      continue;
    }
    accepted.push({
      blob: file,
      url: URL.createObjectURL(file),
      width: 0,
      height: 0,
      bytes: file.size,
      preparedCache: null,
    });
  }

  if (accepted.length === 0) {
    const reasons = [];
    if (rejectedType > 0) {
      reasons.push(`${rejectedType} 张格式不支持`);
    }
    if (rejectedSize > 0) {
      reasons.push(`${rejectedSize} 张超过 40 MB`);
    }
    if (rejectedLimit > 0) {
      reasons.push(`${rejectedLimit} 张超过数量上限`);
    }
    setStatus("没有加入参考图", reasons.join("，") || `当前模型最多接收 ${limit} 张参考图`);
    return;
  }

  state.references.push(...accepted);
  if (state.mode === "generations" || (state.mode === "inpaint" && preset?.mask !== true)) {
    state.mode = "edits";
    writeSettings();
  }
  renderReferences();
  void syncChannel();
  const skipped = rejectedType + rejectedSize + rejectedLimit;
  setStatus(
    `已加入 ${accepted.length} 张参考图`,
    skipped === 0
      ? `${state.references.length} / ${limit} 张，第一张作为图生图底图`
      : `已忽略 ${skipped} 张；${state.references.length} / ${limit} 张`,
  );
}

export function clearReferences() {
  if (state.references.length === 0) {
    return;
  }
  for (const item of state.references) {
    revokeReference(item);
  }
  state.references = [];
  resetMask();
  settleModeAfterReferences();
  renderReferences();
  void syncChannel();
}

function removeReference(index) {
  const [removed] = state.references.splice(index, 1);
  if (removed === undefined) {
    return;
  }
  revokeReference(removed);
  if (index === 0) {
    resetMask();
  }
  settleModeAfterReferences();
  renderReferences();
  void syncChannel();
}

function moveReference(from, to) {
  if (from === to || from < 0 || to < 0 || from >= state.references.length || to >= state.references.length) {
    return;
  }
  const [item] = state.references.splice(from, 1);
  state.references.splice(to, 0, item);
  if (from === 0 || to === 0) {
    resetMask();
  }
  renderReferences();
  void syncChannel();
}

// 把某张参考图提到第一位，第一张是图生图的底图。
function promoteReference(index) {
  moveReference(index, 0);
}

let referenceMenuButton = null;

function closeReferenceMenu() {
  if (el.referenceMenu.hidden) {
    return;
  }
  el.referenceMenu.hidden = true;
  el.referenceMenu.replaceChildren();
  if (referenceMenuButton !== null) {
    referenceMenuButton.setAttribute("aria-expanded", "false");
  }
  referenceMenuButton = null;
}

function referenceMenuItem(label, action, disabled = false, danger = false) {
  const button = create(
    "button",
    danger ? "card-menu-item danger-text" : "card-menu-item",
    label,
  );
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.disabled = disabled;
  button.addEventListener("click", () => {
    closeReferenceMenu();
    action();
  });
  el.referenceMenu.append(button);
}

function openReferenceMenu(button, index) {
  if (referenceMenuButton === button && !el.referenceMenu.hidden) {
    closeReferenceMenu();
    return;
  }
  closeReferenceMenu();
  referenceMenuButton = button;
  button.setAttribute("aria-expanded", "true");
  el.referenceMenu.replaceChildren();
  referenceMenuItem("移到最前", () => promoteReference(index), index === 0);
  referenceMenuItem("左移", () => moveReference(index, index - 1), index === 0);
  referenceMenuItem("右移", () => moveReference(index, index + 1), index >= state.references.length - 1);
  const divider = create("div", "card-menu-divider");
  divider.setAttribute("role", "separator");
  el.referenceMenu.append(divider);
  referenceMenuItem("移除", () => removeReference(index), false, true);
  el.referenceMenu.hidden = false;

  const anchor = button.getBoundingClientRect();
  const panel = el.referenceMenu.getBoundingClientRect();
  const left = Math.min(
    window.innerWidth - panel.width - 8,
    Math.max(8, anchor.right - panel.width),
  );
  const below = anchor.bottom + 6;
  const top = below + panel.height > window.innerHeight - 8
    ? Math.max(8, anchor.top - panel.height - 6)
    : below;
  el.referenceMenu.style.left = `${left}px`;
  el.referenceMenu.style.top = `${top}px`;
  el.referenceMenu.querySelector("button:not([disabled])")?.focus({ preventScroll: true });
}

export function renderReferences() {
  el.referenceGrid.innerHTML = "";
  state.references.forEach((item, index) => {
    const card = document.createElement("div");
    card.className = index === 0 ? "reference-card primary" : "reference-card";
    card.draggable = true;
    card.title = item.bytes > 0 ? formatBytes(item.bytes) : "";

    card.addEventListener("dragstart", (event) => {
      draggedReferenceIndex = index;
      card.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(index));
    });
    card.addEventListener("dragend", () => {
      draggedReferenceIndex = null;
      card.classList.remove("dragging");
      for (const other of el.referenceGrid.querySelectorAll(".reference-card")) {
        other.classList.remove("drop-target");
      }
    });
    card.addEventListener("dragover", (event) => {
      if (draggedReferenceIndex === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      card.classList.add("drop-target");
    });
    card.addEventListener("dragleave", () => {
      card.classList.remove("drop-target");
    });
    card.addEventListener("drop", (event) => {
      if (draggedReferenceIndex === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const from = draggedReferenceIndex;
      draggedReferenceIndex = null;
      card.classList.remove("drop-target");
      moveReference(from, index);
    });

    const image = document.createElement("img");
    image.src = item.url;
    image.alt = `参考图 ${index + 1}`;
    image.draggable = false;
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-label", `参考图 ${index + 1}，点击设为主图`);
    image.addEventListener("click", () => promoteReference(index));
    image.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        promoteReference(index);
      }
    });
    image.addEventListener("load", () => {
      item.width = image.naturalWidth;
      item.height = image.naturalHeight;
      const dimensions = item.width > 0 && item.height > 0 ? `${item.width} × ${item.height}` : "";
      const bytes = formatBytes(item.bytes);
      card.title = [dimensions, bytes, "点击设为主图；拖动可排序"].filter(Boolean).join(" · ");
      image.title = dimensions;
    });
    image.title = "点击设为主图";
    image.addEventListener("error", () => {
      const currentIndex = state.references.indexOf(item);
      setStatus("参考图无法读取", "请更换 PNG、JPEG 或 WebP 图片");
      if (currentIndex >= 0) {
        removeReference(currentIndex);
      }
    });

    const badge = document.createElement("span");
    badge.className = "reference-index";
    badge.textContent = index === 0 ? "主图" : String(index + 1);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "reference-remove";
    remove.textContent = "×";
    remove.title = "移除这张";
    remove.addEventListener("click", () => removeReference(index));

    const menu = document.createElement("button");
    menu.type = "button";
    menu.className = "reference-menu-button";
    menu.textContent = "⇅";
    menu.title = "调整顺序";
    menu.setAttribute("aria-label", `参考图 ${index + 1} 排序菜单`);
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-expanded", "false");
    menu.addEventListener("click", (event) => {
      event.stopPropagation();
      openReferenceMenu(menu, index);
    });

    card.append(image, badge, remove, menu);
    el.referenceGrid.append(card);
  });
}

document.addEventListener("pointerdown", (event) => {
  if (el.referenceMenu.hidden) {
    return;
  }
  if (
    event.target.closest("#referenceMenu") !== null
    || event.target.closest(".reference-menu-button") !== null
  ) {
    return;
  }
  closeReferenceMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el.referenceMenu.hidden) {
    closeReferenceMenu();
  }
});
document.addEventListener("scroll", closeReferenceMenu, true);
window.addEventListener("resize", closeReferenceMenu);
document.addEventListener("view-change", closeReferenceMenu);
document.addEventListener("inspector-drawer-open", closeReferenceMenu);
document.addEventListener("inspector-tab-change", closeReferenceMenu);

function closestAllowedSize(preset, width, height) {
  const target = width / height;
  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const size of preset.sizes) {
    const [candidateWidth, candidateHeight] = size.split("x").map(Number);
    if (!Number.isInteger(candidateWidth) || !Number.isInteger(candidateHeight) || candidateHeight <= 0) {
      continue;
    }
    const score = Math.abs(Math.log(candidateWidth / candidateHeight / target));
    if (score < bestScore) {
      best = [candidateWidth, candidateHeight];
      bestScore = score;
    }
  }
  return best;
}

// 把输出尺寸设成第一张参考图的比例，避免图生图时拉伸变形。
export function matchReferenceSize() {
  const preset = currentPreset();
  const first = state.references[0];
  if (preset === null || first === undefined) {
    setStatus("还没有参考图", "先加入一张图片再匹配尺寸");
    return;
  }
  if (preset.upscale === true) {
    setStatus("放大模型固定为正方形输出", "选择 512 到 2048 的正方形尺寸");
    return;
  }
  if (first.width <= 0 || first.height <= 0) {
    setStatus("参考图正在读取", "图片尺寸可用后再试");
    return;
  }

  let width = first.width;
  let height = first.height;
  if (preset.fixedSize === true) {
    width = preset.width;
    height = preset.height;
  } else if (Array.isArray(preset.sizes) && preset.sizes.length > 0) {
    const matched = closestAllowedSize(preset, width, height);
    if (matched !== null) {
      [width, height] = matched;
    }
  } else {
    const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
    const minimum = Math.max(1, Number(preset.minSize) || 64);
    const maximum = Math.max(minimum, Number(preset.maxSize) || Math.max(width, height));
    let scale = Math.min(1, maximum / Math.max(width, height));
    if (Math.max(width, height) * scale < minimum) {
      scale = minimum / Math.max(width, height);
    }
    const align = (value) => Math.min(maximum, Math.max(minimum, Math.round((value * scale) / multiple) * multiple));
    width = align(width);
    height = align(height);
  }

  el.width.value = String(width);
  el.height.value = String(height);
  syncUi();
  writeSettings();
  setStatus("已匹配参考图尺寸", `${width} × ${height}`);
}

const TOKEN_BLOCK = 16;

function blockCount(width, height) {
  return Math.max(1, Math.ceil(width / TOKEN_BLOCK)) * Math.max(1, Math.ceil(height / TOKEN_BLOCK));
}

function scaledDimensions(width, height, scale) {
  const edgeScale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(width, height));
  const nextScale = edgeScale * scale;
  return {
    width: Math.max(TOKEN_BLOCK, Math.floor((width * nextScale) / TOKEN_BLOCK) * TOKEN_BLOCK),
    height: Math.max(TOKEN_BLOCK, Math.floor((height * nextScale) / TOKEN_BLOCK) * TOKEN_BLOCK),
  };
}

async function ensureDimensions(item) {
  if (item.width > 0 && item.height > 0) {
    return;
  }
  const bitmap = await createImageBitmap(item.blob);
  item.width = bitmap.width;
  item.height = bitmap.height;
  bitmap.close();
}

// VigenFlow 的编辑 worker 按 16 × 16 像素块计算参考图预算。
// 多图超过预算时统一缩小，避免服务端直接拒绝整次请求。
async function referenceBudgetScale(preset) {
  const budget = Number(preset?.referenceTokenLimit) || 0;
  if (budget <= 0 || state.references.length === 0) {
    return 1;
  }
  for (const item of state.references) {
    await ensureDimensions(item);
  }
  let scale = 1;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let tokens = 0;
    for (const item of state.references) {
      const dimensions = scaledDimensions(item.width, item.height, scale);
      tokens += blockCount(dimensions.width, dimensions.height);
    }
    if (tokens <= budget) {
      return scale;
    }
    scale = Math.min(1, Math.sqrt(budget / tokens) * 0.98);
  }
  return Math.max(0.05, scale);
}

async function preparedBase64(item, preset, budgetScale) {
  if (item.preparedCache?.budgetScale === budgetScale) {
    return item.preparedCache.data;
  }
  const bitmap = await createImageBitmap(item.blob);
  try {
    let width = bitmap.width;
    let height = bitmap.height;
    let scale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(width, height)) * budgetScale;
    if (Number(preset?.referenceTokenLimit) > 0) {
      width = Math.max(TOKEN_BLOCK, Math.floor((width * scale) / TOKEN_BLOCK) * TOKEN_BLOCK);
      height = Math.max(TOKEN_BLOCK, Math.floor((height * scale) / TOKEN_BLOCK) * TOKEN_BLOCK);
    } else {
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const key = `${width}x${height}`;
    if (item.preparedCache?.key === key) {
      return item.preparedCache.data;
    }
    if (scale >= 1) {
      const data = await blobToBase64(item.blob);
      item.preparedCache = { key, data, budgetScale };
      return data;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("无法创建参考图缩放画布");
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const type = item.blob.type === "image/png" || item.blob.type === "image/webp" ? "image/png" : "image/jpeg";
    const dataUrl = canvas.toDataURL(type, type === "image/jpeg" ? 0.92 : undefined);
    const data = dataUrl.split(",")[1] ?? "";
    item.preparedCache = { key, data, budgetScale };
    return data;
  } finally {
    bitmap.close();
  }
}

// 请求用的 base64 列表。长边超过 2048 或超出模型参考图预算时先缩小。
export async function referenceBase64List() {
  const preset = currentPreset();
  const budgetScale = await referenceBudgetScale(preset);
  const encoded = [];
  for (const item of state.references) {
    const data = await preparedBase64(item, preset, budgetScale);
    if (data === "") {
      throw new Error("参考图无法读取");
    }
    encoded.push(data);
  }
  return encoded;
}
