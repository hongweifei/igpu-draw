// 主工作区视图：创作、内容库与工作流。

import { el } from "./dom.js";
import { closeInspectorDrawer } from "./layout.js";
import { writeSettings } from "./settings.js";
import { state, WORKSPACE_VIEWS } from "./store.js";

function applyNav() {
  for (const button of el.primaryNav.querySelectorAll("[data-view]")) {
    const active = button.dataset.view === state.view;
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
}

export function setView(view, options = {}) {
  if (!WORKSPACE_VIEWS.includes(view)) {
    return;
  }
  state.view = view;
  el.workspace.dataset.view = view;
  el.inspectorToggle.hidden = view !== "create";
  applyNav();
  if (view !== "create") {
    closeInspectorDrawer();
  }
  if (view === "library") {
    el.stageTitle.textContent = state.resultScope === "private" ? "私密空间" : "内容库";
  }
  document.dispatchEvent(new CustomEvent("view-change", { detail: view }));
  if (options.persist !== false) {
    writeSettings();
  }
}

function updateLibraryCount(count) {
  el.libraryNavCount.textContent = String(count);
  el.libraryNavCount.hidden = count === 0;
}

export function startViews() {
  document.addEventListener("result-count-change", (event) => {
    updateLibraryCount(Number(event.detail) || 0);
  });
  el.primaryNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (button !== null) {
      setView(button.dataset.view);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const index = Number(event.key) - 1;
    if (Number.isInteger(index) && index >= 0 && index < WORKSPACE_VIEWS.length) {
      event.preventDefault();
      setView(WORKSPACE_VIEWS[index]);
    }
  });
  setView(state.view, { persist: false });
}
