// 模型页签的渲染与分区切换。
import { el } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { create } from "../../core/ui.js";
import { buildComfyuiSection } from "../comfyui/section.js";
import { setRyzenModelView, stopRyzenAiPolling } from "../ryzenai.js";

import { formatBytes } from "../../core/format.js";
import {
  groupModels,
  roots,
  summary,
} from "../shared.js";
import { modelState } from "../state.js";
import { buildFilesSection } from "./files.js";
import { buildModelSection, mergeModelGroups } from "./library.js";

import { buildInstallSection, sourceMap } from "./sections.js";

function buildSectionTabs(sections) {


  const tabs = create("div", "tab-strip resource-tabs resource-subtabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "模型管理分区");
  for (const section of sections) {
    const button = create("button", "tab-pill resource-tab", section.label);
    button.type = "button";
    button.dataset.section = section.id;
    button.setAttribute("role", "tab");
    const active = section.id === modelState.baseSection;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    if (section.count !== null) {
      button.append(create("span", "counter", String(section.count)));
    }
    button.addEventListener("click", () => {
      if (modelState.baseSection === section.id) {
        return;
      }
      modelState.baseSection = section.id;
      renderBase();
      el.modelBody.scrollTop = 0;
    });
    tabs.append(button);
  }
  return tabs;
}
export function renderBase() {
  stopRyzenAiPolling();
  el.modelBody.innerHTML = "";
  if (modelState.baseView === null) {
    el.modelBody.append(create("p", "resource-empty", "尚未读取模型清单。"));
    return;
  }
  const sources = sourceMap();
  const allRoots = roots();
  const count = allRoots.reduce((sum, root) => sum + root.count, 0);
  const totalBytes = allRoots.reduce((sum, root) => sum + root.totalBytes, 0);
  const loadedCount = Object.values(modelState.baseView.loaded ?? {}).filter((entry) => entry.presetId !== null).length;
  const presetCount = modelState.baseView.presets.length;
  const localGroups = groupModels(modelState.baseView.presets);
  const ryzenView = modelState.baseView.ryzenai ?? { items: [], installs: {} };
  const ryzenCount = ryzenView.items.length;
  const ryzenBytes = ryzenView.items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const libraryGroups = mergeModelGroups(localGroups, ryzenView.items);
  const customCount = modelState.baseView.presets.filter((preset) => preset.custom === true).length;
  const rootLabels = allRoots.map((root) => root.label).join(" · ");
  const sections = [
    { id: "library", label: "模型库", count: libraryGroups.length },
  ];
  if (allRoots.some((root) => root.id === "comfyui")) {
    sections.push({
      id: "comfy",
      label: "ComfyUI 模型",
      count: modelState.comfyView?.entries?.length ?? null,
    });
  }
  sections.push({ id: "files", label: "模型文件", count });
  sections.push({
    id: "install",
    label: isAdmin() ? "导入与安装" : "导入模型",
    count: null,
  });
  if (!sections.some((section) => section.id === modelState.baseSection)) {
    modelState.baseSection = "library";
  }
  setRyzenModelView(ryzenView);

  el.modelBody.append(
    summary(
      `${libraryGroups.length} 个模型 · ${presetCount + ryzenCount} 种运行方式 · ${count} 个模型文件 · ${formatBytes(totalBytes)}`,
      [
        customCount > 0 ? `其中 ${customCount} 个自定义运行方式` : "",
        ryzenCount > 0 ? `Ryzen AI ${ryzenCount} 个官方模型 · 缓存 ${formatBytes(ryzenBytes)}` : "",
        rootLabels,
        loadedCount > 0 ? `已装载 ${loadedCount} 种` : "未装载模型",
      ].filter((value) => value !== "").join(" · "),
    ),
  );
  el.modelBody.append(buildSectionTabs(sections));

  if (modelState.baseSection === "files") {
    el.modelBody.append(buildFilesSection(allRoots));
  } else if (modelState.baseSection === "install") {
    el.modelBody.append(buildInstallSection(allRoots));
  } else if (modelState.baseSection === "comfy") {
    el.modelBody.append(buildComfyuiSection());
  } else {
    el.modelBody.append(buildModelSection(libraryGroups, sources, renderBase));
  }
}
