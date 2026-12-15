// 设置中心：单一弹窗内切换模型、引擎、助手、联网搜索、网关、下载、申请与成员。
//
// 各面板自带内容与底部操作，外壳只负责分类导航、显隐与统一尺寸。
// 面板自己的打开函数调用 showSettings 定位分类，导航切换只负责刷新当前分类。

import { el } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { startSettingsScope } from "./scope.js";

const SECTIONS = new Set(["model", "directories", "runtime", "nodes", "engine", "assistant", "web", "gateway", "requests", "downloads", "members"]);
const ADMIN_SECTIONS = new Set(["directories", "runtime", "nodes", "engine", "downloads", "members"]);
const refreshers = new Map();
let current = "model";

export function registerSettingsSection(section, refresh) {
  if (!SECTIONS.has(section)) {
    throw new Error(`未知设置分类：${section}`);
  }
  refreshers.set(section, refresh);
}

function renderActive() {
  for (const pane of document.querySelectorAll("[data-settings-pane]")) {
    pane.hidden = pane.dataset.settingsPane !== current;
  }
  for (const button of el.settingsNav.querySelectorAll("[data-settings-section]")) {
    const active = button.dataset.settingsSection === current;
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
}

function revealActiveSection() {
  const active = el.settingsNav.querySelector("[data-settings-section].active");
  const sidebar = el.settingsNav.closest(".settings-sidebar");
  if (active === null || sidebar === null || sidebar.scrollWidth <= sidebar.clientWidth + 1) {
    return;
  }
  active.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function showSettings(section = current) {
  const allowed = SECTIONS.has(section) && (isAdmin() || !ADMIN_SECTIONS.has(section));
  current = allowed ? section : "model";
  el.settingsOverlay.hidden = false;
  renderActive();
  requestAnimationFrame(() => {
    if (!el.settingsOverlay.hidden) {
      revealActiveSection();
    }
  });
  document.dispatchEvent(new CustomEvent("settings-section-changed", { detail: current }));
}

export function openSettings(section) {
  showSettings(section);
  const refresh = refreshers.get(current);
  if (refresh !== undefined) {
    refresh();
  }
}

export function closeSettings() {
  if (el.settingsOverlay.hidden) {
    return;
  }
  el.settingsOverlay.hidden = true;
  document.dispatchEvent(new CustomEvent("settings-section-changed", { detail: null }));
  el.settingsToggle.focus();
}

export function isSettingsSection(section) {
  return !el.settingsOverlay.hidden && current === section;
}

export function startSettings() {
  document.addEventListener("node-changed", () => {
    if (el.settingsOverlay.hidden) {
      return;
    }
    const refresh = refreshers.get(current);
    if (refresh !== undefined) {
      refresh();
    }
  });
  el.settingsNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-settings-section]");
    if (button !== null) {
      openSettings(button.dataset.settingsSection);
    }
  });
  el.settingsClose.addEventListener("click", closeSettings);
  el.settingsOverlay.addEventListener("click", (event) => {
    if (event.target === el.settingsOverlay) {
      closeSettings();
    }
  });
  el.settingsToggle.addEventListener("click", () => openSettings("model"));
  startSettingsScope();
  renderActive();
}
