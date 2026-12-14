// 蒙版：在第一张参考图上涂抹需要重绘的区域。
//
// 画布保存的是透明底上的白色笔迹，应用时转成黑底白图的蒙版，
// 与 stable-diffusion.cpp 的蒙版约定一致。

import { blobToBase64, el, setStatus } from "../core/dom.js";
import { state } from "../core/store.js";

function maskContext() {
  return el.maskCanvas.getContext("2d");
}

function canvasScale() {
  const rect = el.maskCanvas.getBoundingClientRect();
  if (rect.width === 0) {
    return 1;
  }
  return el.maskCanvas.width / rect.width;
}

function canvasPoint(event) {
  const rect = el.maskCanvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * el.maskCanvas.width,
    y: ((event.clientY - rect.top) / rect.height) * el.maskCanvas.height,
  };
}

function paint(event) {
  const context = maskContext();
  const point = canvasPoint(event);
  const radius = (state.brush / 2) * canvasScale();
  context.globalCompositeOperation = state.erasing ? "destination-out" : "source-over";
  context.fillStyle = "#ffffff";
  context.beginPath();
  context.arc(point.x, point.y, radius, 0, Math.PI * 2);
  context.fill();
  state.maskPainted = true;
}

function loadSavedMask() {
  const context = maskContext();
  context.clearRect(0, 0, el.maskCanvas.width, el.maskCanvas.height);
  if (state.maskBase64 === "") {
    state.maskPainted = false;
    return;
  }
  const image = new Image();
  image.onload = () => {
    context.globalCompositeOperation = "source-over";
    context.drawImage(image, 0, 0, el.maskCanvas.width, el.maskCanvas.height);
    state.maskPainted = true;
  };
  image.src = `data:image/png;base64,${state.maskBase64}`;
}

// 底图变化后丢弃旧蒙版。
export function resetMask() {
  state.maskBase64 = "";
  state.maskPainted = false;
}

export function openMaskEditor() {
  const item = state.references[0];
  if (item === undefined) {
    setStatus("还没有参考图", "局部重绘需要先添加一张底图");
    return;
  }
  el.maskOverlay.hidden = false;
  el.maskImage.src = item.url;
  const image = new Image();
  image.onload = () => {
    el.maskCanvas.width = image.naturalWidth;
    el.maskCanvas.height = image.naturalHeight;
    loadSavedMask();
  };
  image.src = item.url;
}

export function closeMaskEditor() {
  el.maskOverlay.hidden = true;
}

export function clearMask() {
  const context = maskContext();
  context.globalCompositeOperation = "source-over";
  context.clearRect(0, 0, el.maskCanvas.width, el.maskCanvas.height);
  resetMask();
}

// 把画布上的笔迹导出成黑底白图的 base64 蒙版；画布为空时不应用。
export async function applyMask() {
  if (!state.maskPainted) {
    setStatus("蒙版为空", "先在底图上涂抹需要重绘的区域");
    return false;
  }
  const context = maskContext();
  context.globalCompositeOperation = "source-over";
  const output = document.createElement("canvas");
  output.width = el.maskCanvas.width;
  output.height = el.maskCanvas.height;
  const target = output.getContext("2d");
  target.fillStyle = "#000000";
  target.fillRect(0, 0, output.width, output.height);
  target.drawImage(el.maskCanvas, 0, 0);
  const blob = await new Promise((resolve) => output.toBlob(resolve, "image/png"));
  state.maskBase64 = await blobToBase64(blob);
  state.maskPainted = true;
  closeMaskEditor();
  return true;
}

export function bindMaskCanvas() {
  let activePointer = null;

  el.maskCanvas.addEventListener("pointerdown", (event) => {
    if (activePointer !== null) {
      return;
    }
    event.preventDefault();
    activePointer = event.pointerId;
    el.maskCanvas.setPointerCapture(event.pointerId);
    paint(event);
  });

  el.maskCanvas.addEventListener("pointermove", (event) => {
    if (event.pointerId === activePointer) {
      paint(event);
    }
  });

  const endPointer = (event) => {
    if (event.pointerId !== activePointer) {
      return;
    }
    activePointer = null;
    try {
      el.maskCanvas.releasePointerCapture(event.pointerId);
    } catch {
    }
  };
  el.maskCanvas.addEventListener("pointerup", endPointer);
  el.maskCanvas.addEventListener("pointercancel", endPointer);
}