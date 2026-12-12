// 模型管理器外壳：页签切换、打开关闭与共享服务入口。

import { el } from "../core/dom.js";
import { openLoraSite } from "../sites/lora-site.js";
import { loadBase } from "./base.js";
import { loadExternalModels, saveExternalModels } from "./external.js";
import { loadLoras } from "./loras.js";
import { closeModelEditor, statusText } from "./shared.js";
import { modelState } from "./state.js";

function setTab(tab) {
  modelState.activeTab = tab;
  for (const button of el.modelTabs.querySelectorAll(".resource-tab")) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  const external = tab === "external";
  el.modelExternalSave.hidden = !external;
  el.modelSiteOpen.hidden = external;
  el.modelSite.hidden = external;
  el.modelDownloads.hidden = external;
  if (tab === "loras") {
    void loadLoras();
  } else if (tab === "external") {
    void loadExternalModels();
  } else {
    void loadBase();
  }
}

export function openModelManager(tab = "base", focus = null) {
  modelState.pendingFocus = focus;
  if (tab === "base" && focus === null) {
    modelState.baseSection = "library";
  }
  if (tab === "loras") {
    modelState.loraScope = "all";
    modelState.loraStatus = "all";
    modelState.loraFilter = "";
  }
  el.modelOverlay.hidden = false;
  setTab(tab);
}

export function closeModelManager() {
  el.modelOverlay.hidden = true;
}

export function refreshModelManager() {
  if (modelState.activeTab === "loras") {
    void loadLoras();
  } else if (modelState.activeTab === "external") {
    void loadExternalModels(true);
  } else {
    void loadBase();
  }
}

export function startModels() {
  el.modelToggle.addEventListener("click", () => openModelManager("base"));
  el.loraManage.addEventListener("click", () => openModelManager("loras"));
  el.modelClose.addEventListener("click", closeModelManager);
  el.modelEditorClose.addEventListener("click", closeModelEditor);
  el.modelEditorOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelEditorOverlay) {
      closeModelEditor();
    }
  });
  el.modelRefresh.addEventListener("click", refreshModelManager);
  el.modelExternalSave.addEventListener("click", () => {
    void saveExternalModels();
  });
  el.modelOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelOverlay) {
      closeModelManager();
    }
  });
  el.modelTabs.addEventListener("click", (event) => {
    const button = event.target.closest(".resource-tab");
    if (button === null) {
      return;
    }
    setTab(button.dataset.tab);
  });
  el.modelSite.addEventListener("click", () => {
    closeModelManager();
    openLoraSite();
  });
  document.addEventListener("model-manager-close", closeModelManager);
  el.modelDownloads.addEventListener("click", () => {
    closeModelManager();
    document.dispatchEvent(new CustomEvent("open-downloads"));
  });
  document.addEventListener("model-files-changed", () => {
    if (!el.modelOverlay.hidden && modelState.activeTab === "base") {
      void loadBase();
    }
  });
  document.addEventListener("loras-changed", () => {
    if (!el.modelOverlay.hidden && modelState.activeTab === "loras") {
      void loadLoras();
    }
  });
}
