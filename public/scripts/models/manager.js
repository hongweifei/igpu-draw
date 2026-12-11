// 模型管理器外壳：页签切换、打开关闭与共享服务入口。

import { el } from "../dom.js";
import { openLoraSite } from "../loraSite.js";
import { loadBase } from "./base.js";
import { loadCustom, renderCustom } from "./custom.js";
import { loadLoras } from "./loras.js";
import { renderModelSettings } from "./settings.js";
import { statusText } from "./shared.js";
import { modelState } from "./state.js";

function setTab(tab) {
  modelState.activeTab = tab;
  for (const button of el.modelTabs.querySelectorAll(".resource-tab")) {
    const active = button.dataset.tab === tab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }
  if (tab === "base") {
    void loadBase();
  } else if (tab === "custom") {
    if (modelState.customView === null) {
      void loadCustom();
    } else {
      renderCustom();
      statusText("自定义模型已就绪");
    }
  } else if (tab === "params") {
    renderModelSettings();
    statusText("模型参数已就绪");
  } else {
    void loadLoras();
  }
}

export function openModelManager(tab = "base", focus = null) {
  modelState.pendingFocus = focus;
  el.modelOverlay.hidden = false;
  setTab(tab);
}

export function closeModelManager() {
  el.modelOverlay.hidden = true;
}

export function refreshModelManager() {
  if (modelState.activeTab === "base") {
    void loadBase();
  } else if (modelState.activeTab === "custom") {
    void loadCustom();
  } else if (modelState.activeTab === "params") {
    renderModelSettings();
    statusText("模型参数已更新");
  } else {
    void loadLoras();
  }
}

export function startModels() {
  el.modelToggle.addEventListener("click", () => openModelManager("base"));
  el.loraManage.addEventListener("click", () => openModelManager("loras"));
  el.modelClose.addEventListener("click", closeModelManager);
  el.modelRefresh.addEventListener("click", refreshModelManager);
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
}
