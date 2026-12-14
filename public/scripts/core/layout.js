// 控制面板的显示方式：宽屏与舞台并排，窄屏作为覆盖式抽屉。
// 舞台始终占据剩余空间，面板可以收起以获得更大的查看区域。

import { el } from "./dom.js";
import { setTab } from "./inspector.js";
import { INSPECTOR_TABS, state } from "./store.js";
import { writeSettings } from "./settings.js";

const wideQuery = window.matchMedia("(min-width: 1101px)");
const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

let previousFocus = null;
let wasDrawerOpen = false;

function drawerOpen() {
  return !wideQuery.matches && state.inspectorOpen;
}

function drawerFocusables() {
  return [...el.inspector.querySelectorAll(FOCUSABLE)].filter(
    (node) => node.getClientRects().length > 0,
  );
}

function apply() {
  const open = drawerOpen();
  el.workspace.classList.toggle("inspector-hidden", wideQuery.matches && state.inspectorHidden);
  el.workspace.classList.toggle("inspector-open", open);
  el.scrim.hidden = !open;
  const expanded = wideQuery.matches ? !state.inspectorHidden : state.inspectorOpen;
  el.inspectorToggle.setAttribute("aria-expanded", String(expanded));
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
}

export function startLayout() {
  el.inspectorToggle.addEventListener("click", toggleInspector);
  el.inspectorClose.addEventListener("click", closeInspector);
  el.scrim.addEventListener("click", closeInspectorDrawer);
  wideQuery.addEventListener("change", apply);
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