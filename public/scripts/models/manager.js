// 模型管理器外壳：页签切换、打开关闭与共享服务入口。

import { el } from "../core/dom.js";
import { openLoraSite } from "../sites/lora-site/lifecycle.js";
import { loadBase } from "./base/load.js";
import { loadOnlineModels, saveOnlineModels } from "./online.js";
import { loadLoras } from "./loras/view.js";
import { closeModelEditor } from "./shared.js";
import { modelState } from "./state.js";
import { closeSettings, isSettingsSection, registerSettingsSection, showSettings } from "../settings/index.js";

function setTab(tab) {
  modelState.activeTab = tab;
  document.dispatchEvent(new CustomEvent("model-tab-changed", { detail: tab }));
  for (const button of el.modelTabs.querySelectorAll(".resource-tab")) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  const online = tab === "online";
  el.modelOnlineSave.hidden = !online;
  el.modelSiteOpen.hidden = online;
  el.modelSite.hidden = online;
  el.modelDownloads.hidden = online;
  if (tab === "loras") {
    void loadLoras();
  } else if (tab === "online") {
    void loadOnlineModels();
  } else {
    void loadBase(true);
  }
}

export function openModelManager(tab = "base", focus = null, options = {}) {
  modelState.pendingFocus = focus;
  if (tab === "base" && focus === null) {
    modelState.baseSection = options.section ?? "library";
    if (typeof options.filter === "string") {
      modelState.libraryFilter = options.filter;
    }
  }
  if (tab === "loras") {
    modelState.loraScope = "all";
    modelState.loraStatus = "all";
    modelState.loraFilter = "";
  }
  showSettings("model");
  setTab(tab);
}

function closeModelManager() {

  closeSettings();
}

function refreshModelManager() {
  if (modelState.activeTab === "loras") {
    void loadLoras({ refresh: true });
  } else if (modelState.activeTab === "online") {
    void loadOnlineModels(true);
  } else {
    void loadBase(true);
  }
}

export function startModels() {
  el.loraManage.addEventListener("click", () => openModelManager("loras"));
  el.modelEditorClose.addEventListener("click", closeModelEditor);
  el.modelEditorOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelEditorOverlay) {
      closeModelEditor();
    }
  });
  el.modelRefresh.addEventListener("click", refreshModelManager);
  el.modelOnlineSave.addEventListener("click", () => {
    void saveOnlineModels();
  });
  el.modelTabs.addEventListener("click", (event) => {
    const button = event.target.closest(".resource-tab");
    if (button === null) {
      return;
    }
    setTab(button.dataset.tab);
  });
  el.modelSite.addEventListener("click", () => {
    closeSettings();
    openLoraSite();
  });
  document.addEventListener("model-manager-close", closeModelManager);
  document.addEventListener("open-comfy-library", () => {
    closeModelEditor();
    closeSettings();
    openModelManager("base", null, { section: "comfy" });
  });
  el.modelDownloads.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("open-downloads"));
  });
  document.addEventListener("model-files-changed", () => {
    if (isSettingsSection("model") && modelState.activeTab === "base") {
      void loadBase(true);
    }
  });
  document.addEventListener("loras-changed", () => {
    if (isSettingsSection("model") && modelState.activeTab === "loras") {
      void loadLoras({ refresh: true });
    }
  });
  registerSettingsSection("model", refreshModelManager);
}
