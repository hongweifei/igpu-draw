// 控制面板的标签页：同一时间只显示一个面板，计数显示在标签上。

import { el } from "./dom.js";
import { writeSettings } from "./settings.js";
import { INSPECTOR_TABS, state } from "./store.js";

function renderTabs() {
  for (const button of el.inspectorTabs.querySelectorAll(".tab")) {
    const active = button.dataset.tab === state.inspectorTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  for (const panel of el.inspectorBody.querySelectorAll(".inspector-panel")) {
    panel.hidden = panel.dataset.panel !== state.inspectorTab;
  }
}

export function setTab(tab) {
  if (!INSPECTOR_TABS.includes(tab)) {
    return;
  }
  state.inspectorTab = tab;
  renderTabs();
  el.inspectorBody.scrollTop = 0;
  writeSettings();
  document.dispatchEvent(new CustomEvent("inspector-tab-change", { detail: tab }));
}

function stepTab(offset) {
  const index = INSPECTOR_TABS.indexOf(state.inspectorTab);
  const next = INSPECTOR_TABS[(index + offset + INSPECTOR_TABS.length) % INSPECTOR_TABS.length];
  setTab(next);
  el.inspectorTabs.querySelector(`.tab[data-tab="${next}"]`)?.focus();
}

export function startInspector() {
  el.inspectorTabs.addEventListener("click", (event) => {
    const button = event.target.closest(".tab");
    if (button !== null) {
      setTab(button.dataset.tab);
    }
  });
  el.inspectorTabs.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      stepTab(1);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepTab(-1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setTab(INSPECTOR_TABS[0]);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      setTab(INSPECTOR_TABS[INSPECTOR_TABS.length - 1]);
    }
  });
  renderTabs();
}