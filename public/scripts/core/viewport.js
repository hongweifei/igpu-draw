// 移动端视口：把 visualViewport 的高度与键盘遮挡量写入 CSS 变量。
//
// Chrome 的 interactive-widget=resizes-content 会直接缩小布局视口；
// iOS 仍保留布局视口并用键盘覆盖。全屏弹层与底部固定区域通过
// --vvh / --kb 跟随真实可视区域，避免输入区落进键盘下方。
//
// 除此之外，iOS 在布局视口不变的情况下聚焦输入框时不会自动滚动，
// 元素可能停在键盘下方。focusin 后延迟检查一次，仅当元素被可视区域
// 遮挡且存在可滚动祖先时才滚动到中心，避免无意义滚动与抖动。

const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "number",
  "password",
  "tel",
  "url",
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

function isEditableField(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === "TEXTAREA") return !el.disabled && !el.readOnly;
  if (tag === "SELECT") return !el.disabled;
  // 未指定 type 的 input 会归一化为 text；非法值同样回落为 text。
  if (tag !== "INPUT") return false;
  return !el.disabled && !el.readOnly && TEXT_INPUT_TYPES.has(el.type);
}

export function startViewport() {
  const root = document.documentElement;
  const coarse = window.matchMedia("(pointer: coarse)");
  const viewport = window.visualViewport;
  let frame = 0;

  const apply = () => {
    frame = 0;
    if (!coarse.matches) {
      root.style.removeProperty("--vvh");
      root.style.removeProperty("--kb");
      return;
    }
    const height = viewport?.height ?? window.innerHeight;
    const offsetTop = viewport?.offsetTop ?? 0;
    const keyboard = Math.max(0, window.innerHeight - height - offsetTop);
    root.style.setProperty("--vvh", `${Math.round(height)}px`);
    root.style.setProperty("--kb", `${Math.round(keyboard)}px`);
  };

  const schedule = () => {
    if (frame === 0) {
      frame = requestAnimationFrame(apply);
    }
  };

  // ---- 聚焦可见性加固 ----

  let revealTimer = 0;
  let revealFrame = 0;
  let lastAttempt = null;

  const cancelReveal = () => {
    if (revealTimer) {
      clearTimeout(revealTimer);
      revealTimer = 0;
    }
    if (revealFrame) {
      cancelAnimationFrame(revealFrame);
      revealFrame = 0;
    }
  };

  const visibleBounds = () => {
    if (viewport) {
      return {
        top: viewport.offsetTop,
        bottom: viewport.offsetTop + viewport.height,
        left: viewport.offsetLeft,
        right: viewport.offsetLeft + viewport.width,
      };
    }
    return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
  };

  // 只有存在真正能滚动的祖先时才值得滚动（否则滚动无法把元素带出来）。
  const scrollableAncestor = (el) => {
    for (
      let node = el.parentElement;
      node && node !== document.body && node !== document.documentElement;
      node = node.parentElement
    ) {
      const style = getComputedStyle(node);
      const overflow = style.overflowY;
      if (
        (overflow === "auto" || overflow === "scroll" || overflow === "overlay") &&
        node.scrollHeight > node.clientHeight + 1
      ) {
        return node;
      }
    }
    // 页面本身可滚动时也算容器；但 html/body 被 overflow:hidden 锁死时
    // 不去滚动文档（scrollIntoView 仍可能强行位移整页）。
    const docEl = document.scrollingElement || document.documentElement;
    if (!docEl || docEl.scrollHeight <= docEl.clientHeight + 1) return null;
    const docOverflow = getComputedStyle(docEl).overflowY;
    const body = document.body;
    const bodyOverflow = body ? getComputedStyle(body).overflowY : "visible";
    if (
      docOverflow === "hidden" ||
      docOverflow === "clip" ||
      bodyOverflow === "hidden" ||
      bodyOverflow === "clip"
    ) {
      return null;
    }
    return docEl;
  };

  const reveal = () => {
    revealFrame = 0;
    if (!coarse.matches) return;
    const el = document.activeElement;
    if (!isEditableField(el) || !el.isConnected) return;
    if (!scrollableAncestor(el)) return;

    const view = visibleBounds();
    const rect = el.getBoundingClientRect();
    // 满宽元素本来就贴着左右边缘，只有真正越界才算被遮挡。
    const occluded =
      rect.bottom > view.bottom - 8 ||
      rect.top < view.top + 8 ||
      rect.right > view.right + 1 ||
      rect.left < view.left - 1;
    if (!occluded) return;

    // 键盘动画会连续触发 resize / scroll。若上一次滚动之后元素位置没变
    // （被容器边界夹住或已无法再滚），就不要再滚第二遍。
    const top = Math.round(rect.top);
    const height = Math.round(view.height);
    if (
      lastAttempt &&
      lastAttempt.el === el &&
      lastAttempt.height === height &&
      lastAttempt.top === top
    ) {
      return;
    }
    lastAttempt = { el, height, top };

    el.scrollIntoView({ block: "center", inline: "nearest" });
  };

  // reset=true 重新计时（用于几何稳定后只滚一次）；默认合并到已有计时器。
  const scheduleReveal = (delay, reset = false) => {
    if (!coarse.matches) return;
    if (revealTimer) {
      if (!reset) return;
      clearTimeout(revealTimer);
    }
    revealTimer = setTimeout(() => {
      revealTimer = 0;
      if (revealFrame === 0) revealFrame = requestAnimationFrame(reveal);
    }, delay);
  };

  const onFocusIn = (event) => {
    if (!coarse.matches) return;
    if (!isEditableField(event.target)) return;
    lastAttempt = null;
    scheduleReveal(200, true);
  };

  const bindFocus = () => {
    document.removeEventListener("focusin", onFocusIn, true);
    if (coarse.matches) {
      document.addEventListener("focusin", onFocusIn, true);
    } else {
      cancelReveal();
    }
  };

  let lastViewportHeight = viewport?.height ?? window.innerHeight;

  // 键盘收起（可视区域变高）时只更新变量，不把元素强行滚回。
  const keyboardRetracting = () => {
    const height = viewport?.height ?? window.innerHeight;
    const grew = height > lastViewportHeight + 40;
    lastViewportHeight = height;
    return grew;
  };

  const onViewportChange = () => {
    schedule();
    if (keyboardRetracting()) {
      cancelReveal();
      lastAttempt = null;
      return;
    }
    scheduleReveal(180, true);
  };

  const onViewportScroll = () => {
    schedule();
    scheduleReveal(220);
  };

  const onOrientationChange = () => {
    schedule();
    lastViewportHeight = viewport?.height ?? window.innerHeight;
    lastAttempt = null;
    scheduleReveal(250, true);
  };

  const onCoarseChange = () => {
    schedule();
    bindFocus();
  };

  viewport?.addEventListener("resize", onViewportChange);
  viewport?.addEventListener("scroll", onViewportScroll);
  window.addEventListener("resize", onViewportChange);
  window.addEventListener("orientationchange", onOrientationChange);
  coarse.addEventListener("change", onCoarseChange);
  bindFocus();
  apply();
}
