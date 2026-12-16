// 控制面板的显示方式：宽屏与舞台并排，平板作为右侧抽屉，手机作为底部弹层。
// 舞台始终占据剩余空间，面板可以收起以获得更大的查看区域。
// 手机创作栏（提示词摘要 + 生成按钮）同步控制面板里的状态，保证单手可达。

import { el } from "./dom.js";
import { focusableNodes } from "./focus.js";
import { setTab } from "./inspector.js";
import { INSPECTOR_TABS, state } from "./store.js";
import { writeSettings } from "./settings.js";

const wideQuery = window.matchMedia("(min-width: 1101px)");
const sheetQuery = window.matchMedia("(max-width: 720px)");

let previousFocus = null;
let wasDrawerOpen = false;

function drawerOpen() {
  return !wideQuery.matches && state.inspectorOpen;
}

function drawerFocusables() {
  return focusableNodes(el.inspector);
}

function apply() {
  const open = drawerOpen();
  const wide = wideQuery.matches;
  el.workspace.classList.toggle("inspector-hidden", wide && state.inspectorHidden);
  el.workspace.classList.toggle("inspector-open", open);
  el.scrim.hidden = !open;
  const expanded = wide ? !state.inspectorHidden : state.inspectorOpen;
  el.inspectorToggle.setAttribute("aria-expanded", String(expanded));
  el.inspector.inert = !wide && !open;
  if (open && !wasDrawerOpen) {
    previousFocus = document.activeElement;
    document.dispatchEvent(new CustomEvent("inspector-drawer-open"));
    requestAnimationFrame(() => {
      if (drawerOpen() && !el.inspector.contains(document.activeElement)) {
        el.inspectorClose.focus({ preventScroll: true });
      }
    });
  } else if (!open && wasDrawerOpen) {
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
    previousFocus = null;
  }
  wasDrawerOpen = open;
}

function toggleInspector() {
  if (wideQuery.matches) {
    state.inspectorHidden = !state.inspectorHidden;
    writeSettings();
  } else {
    state.inspectorOpen = !state.inspectorOpen;
  }
  apply();
}

function closeInspector() {
  if (wideQuery.matches) {
    state.inspectorHidden = true;
    writeSettings();
  } else {
    state.inspectorOpen = false;
  }
  apply();
}

// 生成前只收起窄屏抽屉，宽屏面板保持原样。
export function closeInspectorDrawer() {
  if (wideQuery.matches) {
    return;
  }
  state.inspectorOpen = false;
  apply();
}

export function anyInspectorDrawerOpen() {
  return drawerOpen();
}

// 切到指定面板；面板收起时自动展开，窄屏同时打开抽屉。
export function revealTab(tab) {
  if (state.view !== "create" || !INSPECTOR_TABS.includes(tab)) {
    return;
  }
  setTab(tab);
  if (state.inspectorHidden) {
    state.inspectorHidden = false;
    writeSettings();
  }
  if (!wideQuery.matches) {
    state.inspectorOpen = true;
  }
  apply();
  syncMobileDock();
}

/* ── 手机创作栏 --------------------------------------------------------- */

function syncPromptSummary() {
  if (el.mobilePromptSummary === null) {
    return;
  }
  const value = el.prompt.value.trim().replace(/\s+/g, " ");
  el.mobilePromptSummary.textContent = value === "" ? "写下你想画的内容…" : value;
  el.mobilePromptSummary.classList.toggle("is-placeholder", value === "");
  el.mobilePromptSummary.title = value;
}

function syncMobileGenerate() {
  if (el.mobileGenerate === null) {
    return;
  }
  const stop = el.generate.classList.contains("stop-mode");
  el.mobileGenerate.disabled = el.generate.disabled;
  el.mobileGenerate.classList.toggle("stop-mode", stop);
  if (stop) {
    el.mobileGenerate.textContent = "停止";
  } else if (state.busy) {
    el.mobileGenerate.textContent = "处理中";
  } else {
    el.mobileGenerate.textContent = "生成";
  }
}

export function syncMobileDock() {
  syncPromptSummary();
  syncMobileGenerate();
}

function bindMobileDock() {
  if (el.mobilePromptOpen !== null) {
    el.mobilePromptOpen.addEventListener("click", () => {
      revealTab("compose");
      requestAnimationFrame(() => {
        if (drawerOpen()) {
          el.prompt.focus({ preventScroll: true });
        }
      });
    });
  }
  if (el.mobileGenerate !== null) {
    el.mobileGenerate.addEventListener("click", () => {
      el.generate.click();
    });
    const observer = new MutationObserver(syncMobileGenerate);
    observer.observe(el.generate, {
      attributes: true,
      attributeFilter: ["disabled", "class"],
      childList: true,
      characterData: true,
      subtree: true,
    });
  }
  el.prompt.addEventListener("input", syncPromptSummary);
  el.prompt.addEventListener("change", syncPromptSummary);
  syncMobileDock();
}

/* ── 手机底部弹层拖动关闭 ----------------------------------------------- */

function bindInspectorDrag() {
  const grabber = el.inspectorGrabber;
  if (grabber === null) {
    return;
  }
  let drag = null;

  const finish = (event) => {
    if (drag === null || event.pointerId !== drag.id) {
      return;
    }
    const elapsed = Math.max(1, performance.now() - drag.startTime);
    const velocity = drag.dy / elapsed;
    const shouldClose = drag.dy > 84 || (drag.dy > 28 && velocity > 0.5);
    drag = null;
    el.inspector.style.transition = "";
    el.inspector.style.transform = "";
    if (shouldClose) {
      closeInspector();
    }
  };

  grabber.addEventListener("pointerdown", (event) => {
    if (!sheetQuery.matches || !drawerOpen()) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    drag = {
      id: event.pointerId,
      startY: event.clientY,
      startTime: performance.now(),
      dy: 0,
    };
    try {
      grabber.setPointerCapture?.(event.pointerId);
    } catch {
      // 合成指针事件或指针已释放时忽略捕获失败。
    }
    el.inspector.style.transition = "none";
    event.preventDefault();
  });
  grabber.addEventListener("pointermove", (event) => {
    if (drag === null || event.pointerId !== drag.id) {
      return;
    }
    drag.dy = Math.max(-12, event.clientY - drag.startY);
    el.inspector.style.transform = `translateY(${Math.max(0, drag.dy)}px)`;
  });
  grabber.addEventListener("pointerup", finish);
  grabber.addEventListener("pointercancel", finish);
  grabber.addEventListener("lostpointercapture", (event) => {
    if (drag !== null) {
      finish(event);
    }
  });
}

export function startLayout() {
  el.inspectorToggle.addEventListener("click", toggleInspector);
  el.inspectorClose.addEventListener("click", closeInspector);
  el.scrim.addEventListener("click", closeInspectorDrawer);
  wideQuery.addEventListener("change", apply);
  bindMobileDock();
  bindInspectorDrag();
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "Tab"
      || !drawerOpen()
      || document.querySelector(".overlay:not([hidden])") !== null
    ) {
      return;
    }
    const nodes = drawerFocusables();
    if (nodes.length === 0) {
      event.preventDefault();
      el.inspectorClose.focus();
      return;
    }
    const current = document.activeElement;
    const index = nodes.indexOf(current);
    if (index === -1) {
      event.preventDefault();
      nodes[0].focus();
      return;
    }
    if (!event.shiftKey && index === nodes.length - 1) {
      event.preventDefault();
      nodes[0].focus();
    } else if (event.shiftKey && index === 0) {
      event.preventDefault();
      nodes[nodes.length - 1].focus();
    }
  });
  apply();
}
