// 生成结果查看：大图直出、平移缩放、详情侧栏与结果操作。

import { postJson } from "../core/api.js";
import { channelLabel } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { copyResultPrompt, downloadResultImage, replayResult, useResultAsReference } from "./actions.js";
import { create } from "../core/ui.js";
import { isNsfwHidden, revealNsfw } from "./privacy.js";

const MAX_SCALE = 12;
const MIN_SCALE = 1;

let current = null;
const view = {
  scale: 1,
  x: 0,
  y: 0,
  baseWidth: 0,
  baseHeight: 0,
  fitScale: 1,
  naturalWidth: 0,
  naturalHeight: 0,
  dragging: false,
  pointerStartX: 0,
  pointerStartY: 0,
  originX: 0,
  originY: 0,
  pointers: new Map(),
  pinch: null,
};

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function measureImage() {
  view.baseWidth = el.viewerImage.offsetWidth || el.viewerImage.naturalWidth || 0;
  view.baseHeight = el.viewerImage.offsetHeight || el.viewerImage.naturalHeight || 0;
  view.naturalWidth = el.viewerImage.naturalWidth || view.baseWidth;
  view.naturalHeight = el.viewerImage.naturalHeight || view.baseHeight;
  const width = el.viewerCanvas.clientWidth;
  const height = el.viewerCanvas.clientHeight;
  view.fitScale = view.baseWidth > 0 && view.baseHeight > 0
    ? Math.max(1, Math.min(width / view.baseWidth, height / view.baseHeight))
    : 1;
}

function clampTranslation() {
  const width = el.viewerCanvas.clientWidth;
  const height = el.viewerCanvas.clientHeight;
  const scaledWidth = view.baseWidth * view.scale;
  const scaledHeight = view.baseHeight * view.scale;
  const limitX = Math.max(0, (scaledWidth - width) / 2);
  const limitY = Math.max(0, (scaledHeight - height) / 2);
  view.x = clamp(view.x, -limitX, limitX);
  view.y = clamp(view.y, -limitY, limitY);
}

function canPan() {
  return view.baseWidth * view.scale > el.viewerCanvas.clientWidth + 1
    || view.baseHeight * view.scale > el.viewerCanvas.clientHeight + 1;
}

function applyTransform() {
  clampTranslation();
  el.viewerImage.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
  el.viewerCanvas.classList.toggle("zoomed", canPan());
  el.viewerCanvas.classList.toggle("dragging", view.dragging);
  const percent = view.baseWidth > 0
    ? (view.baseWidth * view.scale / view.naturalWidth) * 100
    : 100;
  el.viewerZoomValue.textContent = `${Math.round(percent)}%`;
  el.viewerZoomOut.disabled = view.scale <= MIN_SCALE + 0.001;
  el.viewerZoomIn.disabled = view.scale >= MAX_SCALE - 0.001;
  el.viewerZoomActual.disabled = view.baseWidth <= 0;
}

function resetView() {
  measureImage();
  view.scale = view.fitScale;
  view.x = 0;
  view.y = 0;
  applyTransform();
}

function setZoom(nextScale, clientX, clientY) {
  if (el.viewerOverlay.hidden || current === null || view.baseWidth <= 0) {
    return;
  }
  const next = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  if (Math.abs(next - view.scale) < 0.001) {
    return;
  }
  const rect = el.viewerCanvas.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const pointX = clientX === undefined ? centerX : clientX;
  const pointY = clientY === undefined ? centerY : clientY;
  const localX = (pointX - centerX - view.x) / view.scale;
  const localY = (pointY - centerY - view.y) / view.scale;
  view.scale = next;
  view.x = pointX - centerX - localX * next;
  view.y = pointY - centerY - localY * next;
  applyTransform();
}

function actualScale() {
  return view.baseWidth > 0 ? view.naturalWidth / view.baseWidth : 1;
}

function setActualSize() {
  setZoom(actualScale());
}

function toggleActualSize() {
  const target = actualScale();
  const nearActual = Math.abs(view.scale - target) < 0.08;
  setZoom(nearActual ? view.fitScale : target);
}

function setDetails(visible) {
  el.viewerShell.classList.toggle("details-hidden", !visible);
  el.viewerDetailsToggle.textContent = visible ? "隐藏详情" : "详情";
  el.viewerDetailsToggle.setAttribute("aria-expanded", String(visible));
  requestAnimationFrame(() => {
    if (current !== null) {
      resetView();
    }
  });
}

function fact(label, value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const row = create("div", "viewer-fact");
  row.append(create("dt", "", label), create("dd", "", String(value)));
  return row;
}

function setFacts(result) {
  el.viewerFacts.innerHTML = "";
  const facts = [
    fact("模型", result.presetLabel),
    fact("通道", result.channelLabel || channelLabel(result.channel)),
    fact("模式", result.modeLabel),
    fact("尺寸", `${result.width} × ${result.height}`),
    fact("步数", result.steps),
    fact("引导强度", result.cfgScale),
    fact("种子", `${result.seed}${result.seedMode === "random" ? " · 随机" : " · 固定"}`),
    fact("采样器", result.sampler),
    fact("调度器", result.scheduler),
    fact("张数", result.batchSize),
    fact("重绘强度", result.mode === "edits" || result.mode === "inpaint" ? result.strength : ""),
    fact("参考图", result.referenceCount > 0 ? `${result.referenceCount} 张` : "无"),
    fact("蒙版", result.hasMask ? "已应用" : "无"),
    fact("LoRA", result.loras?.length > 0 ? `${result.loras.length} 个` : "无"),
    fact("NSFW", result.nsfw === true ? "已标记" : "未标记"),
    fact("空间", result.private === true ? "私密空间" : "公开结果"),
    fact("用时", `${(Number(result.durationMs) / 1000).toFixed(1)} 秒`),
    fact("创建时间", new Date(result.createdAt).toLocaleString()),
  ].filter((item) => item !== null);
  for (const row of facts) {
    el.viewerFacts.append(row);
  }
}

function setLoras(result) {
  el.viewerLoras.innerHTML = "";
  const loras = Array.isArray(result.loras) ? result.loras : [];
  el.viewerLorasBlock.hidden = loras.length === 0;
  for (const item of loras) {
    const row = create("div", "viewer-lora");
    row.append(create("span", "", item.label || item.id));
    if (typeof item.trigger === "string" && item.trigger !== "") {
      row.append(create("span", "viewer-lora-trigger", `触发词：${item.trigger}`));
    }
    row.append(create("span", "viewer-lora-weight", `权重 ${Number(item.weight).toFixed(2)}`));
    el.viewerLoras.append(row);
  }
}

function applyViewerImage() {
  if (current === null) {
    return;
  }
  const image = current.result.images[current.index];
  const hidden = isNsfwHidden(current.result);
  el.viewerNsfwCover.hidden = !hidden;
  el.viewerImage.hidden = false;
  if (el.viewerImage.dataset.url !== image.url) {
    el.viewerImage.dataset.url = image.url;
    el.viewerImage.src = image.url;
    el.viewerImage.alt = current.result.prompt === "" ? current.result.modeLabel : current.result.prompt;
  }
  el.viewerImage.classList.toggle("viewer-image-blurred", hidden);
}

function render() {
  if (current === null) {
    return;
  }
  const { result, index } = current;
  const image = result.images[index];
  const prompt = result.prompt.trim();
  el.viewerTitle.textContent = prompt === "" ? result.modeLabel || "生成结果" : prompt;
  el.viewerTitle.title = prompt;
  el.viewerIndex.textContent = `${index + 1} / ${result.imageCount}`;
  applyViewerImage();
  el.viewerPrompt.textContent = result.prompt;
  el.viewerNegative.textContent = result.negativePrompt;
  el.viewerNegativeBlock.hidden = result.negativePrompt === "";
  el.viewerFavorite.textContent = result.favorite === true ? "已收藏" : "收藏";
  el.viewerFavorite.setAttribute("aria-pressed", String(result.favorite === true));
  el.viewerNsfw.textContent = result.nsfw === true ? "取消 NSFW 标记" : "标记 NSFW";
  el.viewerPrivate.textContent = result.private === true ? "移出私密空间" : "移入私密空间";
  el.viewerPrev.disabled = index <= 0;
  el.viewerNext.disabled = index >= result.imageCount - 1;
  el.viewerPrev.hidden = result.imageCount <= 1;
  el.viewerNext.hidden = result.imageCount <= 1;
  el.viewerMeta.textContent = result.id;
  setFacts(result);
  setLoras(result);
}

export function openViewer(result, index) {
  current = { result, index };
  render();
  setDetails(false);
  el.viewerOverlay.hidden = false;
  requestAnimationFrame(resetView);
}

export function closeViewer() {
  if (el.viewerOverlay.hidden) {
    return;
  }
  el.viewerOverlay.hidden = true;
  el.viewerNsfwCover.hidden = true;
  el.viewerImage.classList.remove("viewer-image-blurred");
  el.viewerImage.removeAttribute("src");
  delete el.viewerImage.dataset.url;
  el.viewerImage.style.transform = "";
  current = null;
  view.scale = MIN_SCALE;
  view.x = 0;
  view.y = 0;
  view.pointers.clear();
  view.pinch = null;
  view.dragging = false;
}

function move(offset) {
  if (current === null) {
    return;
  }
  const next = current.index + offset;
  if (next < 0 || next >= current.result.imageCount) {
    return;
  }
  current.index = next;
  render();
  requestAnimationFrame(resetView);
}

async function toggleFavorite() {
  if (current === null) {
    return;
  }
  const result = current.result;
  try {
    const updated = await postJson(`/api/results/${result.id}/favorite`, {
      favorite: result.favorite !== true,
    });
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    result.favorite = updated.favorite === true;
    render();
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(result.favorite ? "已收藏结果" : "已取消收藏", "");
  } catch (error) {
    setStatus("收藏失败", error.message);
  }
}

async function deleteCurrent() {
  if (current === null) {
    return;
  }
  const result = current.result;
  const confirmed = window.confirm("删除这次生成结果？\n\n图片与参数记录会从磁盘删除，此操作无法撤销。");
  if (!confirmed) {
    return;
  }
  try {
    await postJson(`/api/results/${result.id}/delete`, {});
    closeViewer();
    document.dispatchEvent(new CustomEvent("result-deleted", { detail: result.id }));
    setStatus("结果已删除", result.id);
  } catch (error) {
    setStatus("删除结果失败", error.message);
  }
}

async function updateViewerFlags(patch) {
  if (current === null) {
    return;
  }
  try {
    const updated = await postJson(`/api/results/${current.result.id}/flags`, patch);
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    Object.assign(current.result, {
      nsfw: updated.nsfw,
      private: updated.private,
      favorite: updated.favorite,
    });
    render();
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(
      patch.nsfw === true ? "已标记 NSFW" : patch.nsfw === false ? "已取消 NSFW 标记" : patch.private === true ? "已移入私密空间" : "已移出私密空间",
      "",
    );
  } catch (error) {
    setStatus("更新结果标记失败", error.message);
  }
}

function pointerPositions() {
  return [...view.pointers.values()];
}

function onPointerDown(event) {
  if (el.viewerOverlay.hidden || (event.pointerType === "mouse" && event.button !== 0)) {
    return;
  }
  if (event.target.closest(".viewer-nsfw-cover") !== null) {
    return;
  }
  el.viewerCanvas.setPointerCapture(event.pointerId);
  view.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (view.pointers.size === 2) {
    view.dragging = false;
    view.pinch = null;
    applyTransform();
    return;
  }
  if (canPan()) {
    view.dragging = true;
    view.pointerStartX = event.clientX;
    view.pointerStartY = event.clientY;
    view.originX = view.x;
    view.originY = view.y;
    applyTransform();
  }
}

function onPointerMove(event) {
  if (!view.pointers.has(event.pointerId)) {
    return;
  }
  view.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const points = pointerPositions();
  if (points.length >= 2) {
    const [first, second] = points;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    const center = {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
    };
    if (view.pinch === null) {
      view.pinch = { distance, center };
      return;
    }
    if (view.pinch.distance > 0 && distance > 0) {
      setZoom(view.scale * (distance / view.pinch.distance), center.x, center.y);
    }
    view.x += center.x - view.pinch.center.x;
    view.y += center.y - view.pinch.center.y;
    view.pinch = { distance, center };
    applyTransform();
    return;
  }
  if (!view.dragging) {
    return;
  }
  view.x = view.originX + (event.clientX - view.pointerStartX);
  view.y = view.originY + (event.clientY - view.pointerStartY);
  applyTransform();
}

function onPointerUp(event) {
  if (!view.pointers.has(event.pointerId)) {
    return;
  }
  view.pointers.delete(event.pointerId);
  if (view.pointers.has(event.pointerId)) {
    return;
  }
  try {
    el.viewerCanvas.releasePointerCapture(event.pointerId);
  } catch {
  }
  view.pinch = null;
  const remaining = pointerPositions();
  if (remaining.length === 1 && canPan()) {
    const point = remaining[0];
    view.dragging = true;
    view.pointerStartX = point.x;
    view.pointerStartY = point.y;
    view.originX = view.x;
    view.originY = view.y;
  } else {
    view.dragging = false;
  }
  applyTransform();
}

export function bindViewer() {
  el.viewerClose.addEventListener("click", closeViewer);
  el.viewerOverlay.addEventListener("click", (event) => {
    if (event.target === el.viewerOverlay) {
      closeViewer();
    }
  });
  el.viewerDetailsToggle.addEventListener("click", () => {
    setDetails(el.viewerShell.classList.contains("details-hidden"));
  });
  el.viewerDownload.addEventListener("click", () => {
    if (current !== null) {
      downloadResultImage(current.result, current.index);
    }
  });
  el.viewerFavorite.addEventListener("click", () => {
    void toggleFavorite();
  });
  el.viewerPrev.addEventListener("click", () => move(-1));
  el.viewerNext.addEventListener("click", () => move(1));
  el.viewerCopy.addEventListener("click", () => {
    if (current !== null) {
      void copyResultPrompt(current.result);
    }
  });
  el.viewerReference.addEventListener("click", () => {
    if (current !== null) {
      const { result, index } = current;
      closeViewer();
      void useResultAsReference(result, index);
    }
  });
  el.viewerReplay.addEventListener("click", () => {
    if (current !== null) {
      const result = current.result;
      closeViewer();
      void replayResult(result);
    }
  });
  el.viewerDelete.addEventListener("click", () => {
    void deleteCurrent();
  });
  el.viewerNsfwReveal.addEventListener("click", () => {
    if (current !== null) {
      revealNsfw(current.result.id);
      applyViewerImage();
      requestAnimationFrame(resetView);
    }
  });
  el.viewerNsfw.addEventListener("click", () => {
    if (current !== null) {
      void updateViewerFlags({ nsfw: current.result.nsfw !== true });
    }
  });
  el.viewerPrivate.addEventListener("click", () => {
    if (current !== null) {
      void updateViewerFlags({ private: current.result.private !== true });
    }
  });
  document.addEventListener("nsfw-mode-change", () => {
    if (!el.viewerOverlay.hidden) {
      applyViewerImage();
      requestAnimationFrame(resetView);
    }
  });
  document.addEventListener("nsfw-revealed", (event) => {
    if (!el.viewerOverlay.hidden && current !== null && event.detail === current.result.id) {
      applyViewerImage();
      requestAnimationFrame(resetView);
    }
  });

  el.viewerImage.addEventListener("load", () => {
    if (!el.viewerOverlay.hidden && current !== null) {
      requestAnimationFrame(resetView);
    }
  });
  el.viewerZoomOut.addEventListener("click", () => setZoom(view.scale / 1.35));
  el.viewerZoomIn.addEventListener("click", () => setZoom(view.scale * 1.35));
  el.viewerZoomFit.addEventListener("click", resetView);
  el.viewerZoomActual.addEventListener("click", setActualSize);
  el.viewerCanvas.addEventListener("wheel", (event) => {
    if (el.viewerOverlay.hidden) {
      return;
    }
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    setZoom(view.scale * Math.exp(-delta * 0.0018), event.clientX, event.clientY);
  }, { passive: false });
  el.viewerCanvas.addEventListener("dblclick", (event) => {
    if (event.target === el.viewerImage) {
      event.preventDefault();
      toggleActualSize();
    }
  });
  el.viewerCanvas.addEventListener("pointerdown", onPointerDown);
  el.viewerCanvas.addEventListener("pointermove", onPointerMove);
  el.viewerCanvas.addEventListener("pointerup", onPointerUp);
  el.viewerCanvas.addEventListener("pointercancel", onPointerUp);

  const observer = new ResizeObserver(() => {
    if (el.viewerOverlay.hidden || current === null) {
      return;
    }
    requestAnimationFrame(() => {
      if (el.viewerOverlay.hidden || current === null) {
        return;
      }
      measureImage();
      applyTransform();
    });
  });
  observer.observe(el.viewerCanvas);

  document.addEventListener("keydown", (event) => {
    if (el.viewerOverlay.hidden || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setZoom(view.scale * 1.35);
    } else if (event.key === "-") {
      event.preventDefault();
      setZoom(view.scale / 1.35);
    } else if (event.key === "0") {
      event.preventDefault();
      resetView();
    } else if (event.key === "1") {
      event.preventDefault();
      setActualSize();
    } else if (event.key === "f") {
      event.preventDefault();
      void toggleFavorite();
    } else if (event.key === "d") {
      event.preventDefault();
      if (current !== null) {
        downloadResultImage(current.result, current.index);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      move(1);
    }
  });
}
