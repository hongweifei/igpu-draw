// 模型清单的读取，以及页签刷新事件监听。
import { getJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { isSettingsSection } from "../../settings/index.js";
import { statusText } from "../shared.js";
import { modelState } from "../state.js";
import { focusInstall } from "../install/shared.js";
import { fileViews } from "./files.js";
import { renderBase } from "./view.js";

document.addEventListener("model-base-stale", () => {
  if (isSettingsSection("model") && modelState.activeTab === "base") {
    void loadBase();
  }
});
document.addEventListener("model-section", (event) => {
  if (typeof event.detail !== "string" || modelState.baseView === null) {
    return;
  }
  if (modelState.baseSection === event.detail) {
    return;
  }
  modelState.baseSection = event.detail;
  if (modelState.activeTab === "base") {
    renderBase();
  }
});

export async function loadBase(refresh = false) {
  const ticket = ++modelState.baseRequest;
  statusText("正在读取模型清单…");
  try {
    if (refresh) {
      fileViews.clear();
    }
    const payload = await getJson(`/api/models${refresh ? "?refresh=1" : ""}`);
    if (ticket !== modelState.baseRequest) {
      return;
    }
    modelState.baseView = payload;
    if (payload.roots.some((root) => root.id === "comfyui")) {
      try {
        const comfyView = await getJson("/api/models/comfyui");
        if (ticket !== modelState.baseRequest) {
          return;
        }
        modelState.comfyView = comfyView;
      } catch (error) {
        if (ticket !== modelState.baseRequest) {
          return;
        }
        modelState.comfyView = {
          root: null,
          manager: {
            available: false,
            source: "ComfyUI Manager",
            updatedAt: 0,
            total: 0,
            catalogCount: 0,
            templateCount: 0,
            templateFiles: 0,
            totalCount: 0,
            skippedLoras: 0,
            skippedOthers: 0,
          },
          entries: [],
          packages: [],
          error: error.message,
        };
      }
    } else {
      modelState.comfyView = null;
    }
    if (modelState.activeTab === "base") {
      renderBase();
      statusText("模型清单已更新");
      if (modelState.pendingFocus !== null) {
        const focus = modelState.pendingFocus;
        modelState.pendingFocus = null;
        focusInstall(focus);
      }
    }
  } catch (error) {
    statusText(`模型清单读取失败：${error.message}`);
    setStatus("模型清单读取失败", error.message);
  }
}
