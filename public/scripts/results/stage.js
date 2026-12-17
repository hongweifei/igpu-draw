// 结果图像舞台：缩放、拖动、缩放控件、图片切换与 NSFW 遮罩。

import { create } from "../core/ui.js";
import { isNsfwHidden, revealNsfw } from "./privacy.js";

const MAX_SCALE = 12;
const MIN_SCALE = 1;

export function createResultStage(options = {}) {
  const root = options.root ?? create("div", "viewer-stage");
  root.classList.add("viewer-stage");

  const previous = create("button", "viewer-nav prev", "‹");
  previous.type = "button";
  previous.setAttribute("aria-label", "上一张");
  const next = create("button", "viewer-nav next", "›");
  next.type = "button";
  next.setAttribute("aria-label", "下一张");

  const canvas = create("div", "viewer-canvas");
  const image = create("img");
  image.draggable = false;
  const video = create("video");
  video.controls = true;
  video.loop = true;
  video.playsInline = true;
  video.draggable = false;
  video.hidden = true;
  const cover = create("div", "viewer-nsfw-cover");
  cover.hidden = true;
  const coverLabel = create("span", "viewer-nsfw-label", "NSFW");
  const reveal = create("button", "primary small", "显示 NSFW 内容");
  reveal.type = "button";
  cover.append(coverLabel, reveal);
  const previewWait = create("div", "viewer-preview-wait");
  previewWait.hidden = true;
  previewWait.append(create("span", "preview-spinner"), create("span", "", "等待首帧预览"));
  canvas.append(image, video, cover, previewWait);

  const count = create("span", "viewer-stage-index");
  count.hidden = true;

  const tools = create("div", "viewer-tools");
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "图像缩放");
  const zoomOut = create("button", "ghost tiny", "−");
  zoomOut.type = "button";
  zoomOut.setAttribute("aria-label", "缩小");
  const fit = create("button", "ghost tiny", "适应");
  fit.type = "button";
  const actual = create("button", "ghost tiny", "1:1");
  actual.type = "button";
  const zoomIn = create("button", "ghost tiny", "+");
  zoomIn.type = "button";
  zoomIn.setAttribute("aria-label", "放大");
  const zoomValue = create("span", "viewer-zoom-value", "100%");
  tools.append(zoomOut, fit, actual, zoomIn, zoomValue);

  root.append(previous, count, canvas, next, tools);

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
    swipe: null,
  };
  let current = null;
  let showIndex = options.showIndex === true;
  let previewing = false;
  let previewNeedsFit = false;
  let previewGeneration = 0;
  let previewNsfw = false;
  let previewId = null;
  let previewHasFrame = false;
  const previewQueue = [];
  let previewLoading = false;
  let previewSampler = null;

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
  }

  function activeMedia() {
    return video.hidden ? image : video;
  }

  function measureImage() {
    const media = activeMedia();
    const naturalWidth = media === video ? video.videoWidth : image.naturalWidth;
    const naturalHeight = media === video ? video.videoHeight : image.naturalHeight;
    view.baseWidth = media.offsetWidth || naturalWidth || 0;
    view.baseHeight = media.offsetHeight || naturalHeight || 0;
    view.naturalWidth = naturalWidth || view.baseWidth;
    view.naturalHeight = naturalHeight || view.baseHeight;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    view.fitScale = view.baseWidth > 0 && view.baseHeight > 0
      ? Math.max(1, Math.min(width / view.baseWidth, height / view.baseHeight))
      : 1;
  }

  function clampTranslation() {
    const scaledWidth = view.baseWidth * view.scale;
    const scaledHeight = view.baseHeight * view.scale;
    const limitX = Math.max(0, (scaledWidth - canvas.clientWidth) / 2);
    const limitY = Math.max(0, (scaledHeight - canvas.clientHeight) / 2);
    view.x = clamp(view.x, -limitX, limitX);
    view.y = clamp(view.y, -limitY, limitY);
  }

  function canPan() {
    return view.baseWidth * view.scale > canvas.clientWidth + 1
      || view.baseHeight * view.scale > canvas.clientHeight + 1;
  }

  function applyTransform() {
    clampTranslation();
    image.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
    video.style.transform = image.style.transform;
    canvas.classList.toggle("zoomed", canPan());
    canvas.classList.toggle("dragging", view.dragging);
    const percent = view.baseWidth > 0
      ? (view.baseWidth * view.scale / view.naturalWidth) * 100
      : 100;
    zoomValue.textContent = `${Math.round(percent)}%`;
    zoomOut.disabled = view.scale <= MIN_SCALE + 0.001;
    zoomIn.disabled = view.scale >= MAX_SCALE - 0.001;
    actual.disabled = view.baseWidth <= 0;
  }

  function reset() {
    measureImage();
    view.scale = view.fitScale;
    view.x = 0;
    view.y = 0;
    applyTransform();
  }

  function setZoom(nextScale, clientX, clientY) {
    if (current === null || view.baseWidth <= 0) {
      return;
    }
    const next = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    if (Math.abs(next - view.scale) < 0.001) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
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

  function updateNavigation() {
    previous.hidden = previewing || current === null || current.result.imageCount <= 1;
    next.hidden = previous.hidden;
    previous.disabled = current === null || current.index <= 0;
    next.disabled = current === null || current.index >= current.result.imageCount - 1;
    count.hidden = previewing || !showIndex || current === null || current.result.imageCount <= 1;
    count.textContent = current === null ? "" : `${current.index + 1} / ${current.result.imageCount}`;
  }

  function previewHidden() {
    return previewNsfw && previewId !== null && isNsfwHidden({ id: previewId, nsfw: true });
  }

  function applyPreviewPrivacy() {
    if (!previewing || !previewHasFrame) {
      cover.hidden = true;
      return;
    }
    const hidden = previewHidden();
    cover.hidden = !hidden;
    image.classList.toggle("viewer-image-blurred", hidden);
    video.classList.remove("viewer-image-blurred");
  }

  function applyImage() {
    if (current === null || previewing) {
      return;
    }
    const item = current.result.images[current.index];
    const hidden = isNsfwHidden(current.result);
    const isVideo = item.kind === "video" || item.mime?.startsWith("video/");
    cover.hidden = !hidden;
    image.classList.toggle("viewer-image-blurred", hidden);
    video.classList.toggle("viewer-image-blurred", hidden);
    video.controls = !hidden;
    if (isVideo) {
      if (video.dataset.url !== item.url) {
        video.dataset.url = item.url;
        video.src = item.url;
      }
      image.hidden = true;
      video.hidden = false;
    } else {
      if (!video.hidden) {
        video.pause();
      }
      video.hidden = true;
      image.hidden = false;
      if (image.dataset.url !== item.url) {
        image.dataset.url = item.url;
        image.src = item.url;
        image.alt = current.result.prompt || current.result.modeLabel || "生成结果";
      }
    }
  }

  function setResult(result, index = 0) {
    current = {
      result,
      index: clamp(Math.round(index), 0, result.imageCount - 1),
    };
    applyImage();
    updateNavigation();
    requestAnimationFrame(reset);
  }

  function updateResult(result) {
    if (current === null || current.result.id !== result.id) {
      return;
    }
    current.result = result;
    current.index = clamp(current.index, 0, result.imageCount - 1);
    applyImage();
    updateNavigation();
  }

  function setIndex(index) {
    if (current === null) {
      return;
    }
    const nextIndex = clamp(Math.round(index), 0, current.result.imageCount - 1);
    if (nextIndex === current.index) {
      return;
    }
    current.index = nextIndex;
    applyImage();
    updateNavigation();
    requestAnimationFrame(reset);
    options.onIndexChange?.(nextIndex);
  }

  function refreshPrivacy() {
    if (previewing) {
      applyPreviewPrivacy();
      return;
    }
    applyImage();
    requestAnimationFrame(reset);
  }

  previous.addEventListener("click", () => setIndex((current?.index ?? 0) - 1));
  next.addEventListener("click", () => setIndex((current?.index ?? 0) + 1));
  reveal.addEventListener("click", () => {
    if (previewing) {
      if (previewId !== null) {
        revealNsfw(previewId);
        applyPreviewPrivacy();
      }
      return;
    }
    if (current !== null) {
      revealNsfw(current.result.id);
      refreshPrivacy();
    }
  });
  zoomOut.addEventListener("click", () => setZoom(view.scale / 1.35));
  zoomIn.addEventListener("click", () => setZoom(view.scale * 1.35));
  fit.addEventListener("click", reset);
  actual.addEventListener("click", setActualSize);
  function mediaLoaded() {
    if (previewing) {
      if (previewNeedsFit) {
        previewNeedsFit = false;
        requestAnimationFrame(reset);
      }
      return;
    }
    if (current !== null) {
      requestAnimationFrame(reset);
    }
  }

  image.addEventListener("load", mediaLoaded);
  video.addEventListener("loadedmetadata", mediaLoaded);
  canvas.addEventListener("wheel", (event) => {
    if (current === null) {
      return;
    }
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    setZoom(view.scale * Math.exp(-delta * 0.0018), event.clientX, event.clientY);
  }, { passive: false });
  canvas.addEventListener("dblclick", (event) => {
    if (event.target === image || event.target === video) {
      event.preventDefault();
      toggleActualSize();
    }
  });

  function pointerPositions() {
    return [...view.pointers.values()];
  }

  function onPointerDown(event) {
    if (event.target === video || event.target.closest(".viewer-nsfw-cover") !== null || (event.pointerType === "mouse" && event.button !== 0)) {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    view.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (view.pointers.size === 2) {
      view.dragging = false;
      view.pinch = null;
      view.swipe = null;
      applyTransform();
      return;
    }
    view.swipe = event.pointerType !== "mouse" && !canPan()
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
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
      view.swipe = null;
      const [first, second] = points;
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const center = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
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
    if (view.pointers.size > 0) {
      return;
    }
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {
    }
    const swipe = view.swipe;
    view.swipe = null;
    if (
      swipe !== null
      && event.type !== "pointercancel"
      && swipe.id === event.pointerId
      && current !== null
      && !previewing
    ) {
      const dx = event.clientX - swipe.x;
      const dy = event.clientY - swipe.y;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        view.dragging = false;
        setIndex(current.index + (dx < 0 ? 1 : -1));
        return;
      }
      if (dy > 72 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        view.dragging = false;
        options.onDismiss?.();
        return;
      }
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

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  const observer = new ResizeObserver(() => {
    if (current === null) {
      return;
    }
    requestAnimationFrame(() => {
      if (current === null) {
        return;
      }
      measureImage();
      applyTransform();
    });
  });
  observer.observe(canvas);

  function isBlackPreview(source) {
    if (previewSampler === null) {
      previewSampler = document.createElement("canvas");
      previewSampler.width = 16;
      previewSampler.height = 16;
    }
    const context = previewSampler.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      return false;
    }
    try {
      context.clearRect(0, 0, 16, 16);
      context.drawImage(source, 0, 0, 16, 16);
      const pixels = context.getImageData(0, 0, 16, 16).data;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] > 4 || pixels[index + 1] > 4 || pixels[index + 2] > 4) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function startPreviewDrain(generation) {
    if (previewLoading || !previewing) {
      return;
    }
    previewLoading = true;
    void (async () => {
      try {
        while (previewing && generation === previewGeneration && previewQueue.length > 0) {
          const next = previewQueue.shift();
          const loader = new Image();
          loader.decoding = "async";
          const loaded = new Promise((resolve) => {
            loader.addEventListener("load", () => resolve(true), { once: true });
            loader.addEventListener("error", () => resolve(false), { once: true });
          });
          loader.src = next.source;
          const ready = loader.complete && loader.naturalWidth > 0 ? true : await loaded;
          if (!previewing || generation !== previewGeneration) {
            return;
          }
          if (!ready || isBlackPreview(loader)) {
            continue;
          }
          previewNsfw = next.nsfw;
          if (next.id !== null) {
            previewId = next.id;
          }
          previewWait.hidden = true;
          previewHasFrame = true;
          applyPreviewPrivacy();
          delete image.dataset.url;
          image.src = next.source;
          image.alt = previewHidden() ? "NSFW 实时预览" : "实时预览";
          image.hidden = false;
          video.pause();
          video.hidden = true;
        }
      } finally {
        if (generation === previewGeneration) {
          previewLoading = false;
          if (previewing && previewQueue.length > 0) {
            startPreviewDrain(generation);
          }
        }
      }
    })();
  }

  function beginPreview() {
    previewing = true;
    previewNeedsFit = true;
    previewGeneration += 1;
    previewQueue.length = 0;
    previewLoading = false;
    previewNsfw = false;
    previewId = null;
    previewHasFrame = false;
    previewWait.hidden = false;
    if (current !== null && isNsfwHidden(current.result)) {
      video.pause();
      video.hidden = true;
      image.hidden = true;
      cover.hidden = true;
    } else {
      cover.hidden = true;
      image.classList.remove("viewer-image-blurred");
      video.classList.remove("viewer-image-blurred");
      video.hidden = true;
      image.hidden = false;
    }
    updateNavigation();
  }

  function setPreview(source, info = {}) {
    if (!previewing) {
      beginPreview();
    }
    previewQueue.push({
      source,
      id: typeof info.id === "string" && info.id !== "" ? info.id : null,
      nsfw: info.nsfw === true,
    });
    if (previewQueue.length > 16) {
      previewQueue.splice(0, previewQueue.length - 16);
    }
    startPreviewDrain(previewGeneration);
  }

  function endPreview() {
    if (!previewing) {
      return;
    }
    previewing = false;
    previewNeedsFit = false;
    previewGeneration += 1;
    previewQueue.length = 0;
    previewLoading = false;
    previewNsfw = false;
    previewId = null;
    previewHasFrame = false;
    previewWait.hidden = true;
    if (current === null) {
      cover.hidden = true;
      image.classList.remove("viewer-image-blurred");
      video.classList.remove("viewer-image-blurred");
      image.removeAttribute("src");
      delete image.dataset.url;
      image.alt = "";
      video.pause();
      video.removeAttribute("src");
      delete video.dataset.url;
      video.hidden = true;
      image.hidden = false;
    } else {
      applyImage();
    }
    updateNavigation();
    requestAnimationFrame(reset);
  }

  return {
    root,
    index: () => current?.index ?? 0,
    setResult,
    updateResult,
    setIndex,
    reset,
    refreshPrivacy,
    beginPreview,
    setPreview,
    endPreview,
    zoomIn: () => setZoom(view.scale * 1.35),
    zoomOut: () => setZoom(view.scale / 1.35),
    actual: setActualSize,
  };
}
