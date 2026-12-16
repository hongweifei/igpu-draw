// 顶栏模型选择器：按模型分组展示运行方式，并支持搜索、切换、装载与卸载。

import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { selectModelPreset } from "../generation/catalog/model-select.js";
import { loadModelById } from "../generation/generator/run.js";
import { openEnginePanel } from "../engines/index.js";
import { openModelManager } from "./manager.js";
import { groupModels, variantLabel } from "./shared.js";
import { unloadAll } from "../generation/status.js";
import { availablePresets, currentPreset, state } from "../core/store.js";
import { create } from "../core/ui.js";

const coarsePointer = window.matchMedia("(pointer: coarse)");

function loadedPresetIds() {
  return new Set(
    Object.values(state.loaded ?? {})
      .map((entry) => entry.presetId)
      .filter((id) => typeof id === "string" && id !== ""),
  );
}

function matchesPreset(preset, keyword) {
  if (keyword === "") {
    return true;
  }
  return [
    preset.label,
    preset.modelLabel,
    preset.note,
    preset.channelLabel,
    preset.family,
    preset.recipe,
  ]
    .filter((value) => typeof value === "string")
    .some((value) => value.toLowerCase().includes(keyword));
}

function channelMatchesVariant(variant, channel) {
  return variant !== "" && (channel === variant || channel.startsWith(variant));
}

function matchesModel(model, keyword) {
  return [model.label, model.id]
    .filter((value) => typeof value === "string")
    .some((value) => value.toLowerCase().includes(keyword));
}

function renderTrigger() {
  const preset = currentPreset();
  const model = preset === null ? "" : preset.modelLabel ?? preset.family ?? preset.label;
  el.modelPickerName.textContent = preset === null ? "没有可用模型" : model;
  el.modelPickerName.title = preset === null ? "" : `${model} · ${preset.note}`;
  const variant = preset === null ? "" : variantLabel(preset);
  const channel = preset === null ? "" : preset.channelLabel;
  el.modelPickerVariant.textContent = variant;
  el.modelPickerVariant.hidden = variant === "" || variant === model || channelMatchesVariant(variant, channel);
  el.channelBadge.textContent = preset === null ? "—" : preset.channelLabel;
  el.channelBadge.title = preset === null ? "" : preset.note;
}

function selectPreset(preset) {
  selectModelPreset(preset.id);
  closePicker();
}

function startLoad(preset) {
  if (state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再装载模型");
    return;
  }
  if (preset.weightsReady === false) {
    setStatus("权重尚未准备", "先在模型管理或引擎面板准备 VigenFlow 权重");
    return;
  }
  closePicker();
  setStatus("正在装载模型", preset.label);
  loadModelById(preset.id, preset.channel).catch((error) => {
    setStatus("装载失败", error.message);
  });
}

async function unloadPreset(preset, button) {
  if (state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再卸载模型");
    return;
  }
  button.disabled = true;
  try {
    await unloadAll(preset.channel);
    setStatus("模型已卸载", preset.label);
  } catch (error) {
    setStatus("卸载失败", error.message);
    button.disabled = false;
  }
}

function rowTitle(preset, model) {
  const variant = variantLabel(preset);
  return variant === model ? "默认运行方式" : variant;
}

function buildRow(preset, model, loaded) {
  const selected = preset.id === state.presetId;
  const row = create("div", "model-picker-row");
  row.tabIndex = 0;
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", String(selected));
  row.classList.toggle("selected", selected);
  row.title = `${preset.label} · ${preset.note}`;

  const copy = create("span", "model-picker-copy");
  const name = rowTitle(preset, model);
  copy.append(create("span", "model-picker-item-name", name));
  const details = [
    channelMatchesVariant(name, preset.channelLabel) ? "" : preset.channelLabel,
    preset.online === null || preset.online === undefined ? `${preset.steps} 步` : `在线${preset.online.output === "video" ? "视频" : "图片"}`,
    `${preset.width}×${preset.height}`,
    (preset.forwardDepth ?? 0) > 1 ? "转发" : "",
    preset.custom === true ? "自定义" : "",
  ].filter((value) => value !== "");
  copy.append(create("span", "model-picker-meta", details.join(" · ")));
  row.append(copy);

  const stateText = [selected ? "当前" : "", loaded ? "已装载" : ""].filter((value) => value !== "").join(" · ");
  const status = create("span", stateText === "" ? "model-picker-state" : "model-picker-state ready", stateText);
  row.append(status);

  if (preset.onDemand === true || (preset.online !== null && preset.online !== undefined)) {
    const badge = create(
      "span",
      "model-picker-state ready",
      preset.onDemand === true ? "按需" : "在线",
    );
    row.append(badge);
    row.addEventListener("click", (event) => {
      if (event.target.closest(".model-picker-state") !== null) {
        return;
      }
      selectPreset(preset);
    });
    row.addEventListener("keydown", (event) => {
      if (event.target !== row) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectPreset(preset);
      }
    });
    return row;
  }

  if (isAdmin()) {
    const action = create("button", loaded ? "ghost tiny danger-text model-picker-action" : "ghost tiny model-picker-action", loaded ? "卸载" : "装载");
    action.type = "button";
    action.disabled = state.busy || (!loaded && preset.weightsReady === false);
    action.title = loaded
      ? `卸载 ${preset.label}`
      : preset.weightsReady === false
        ? "先在引擎面板准备 VigenFlow 权重"
        : `装载 ${preset.label}`;
    action.addEventListener("click", (event) => {
      event.stopPropagation();
      if (loaded) {
        void unloadPreset(preset, action);
      } else {
        startLoad(preset);
      }
    });
    row.append(action);
  }

  row.addEventListener("click", (event) => {
    if (event.target.closest(".model-picker-action") !== null) {
      return;
    }
    selectPreset(preset);
  });
  row.addEventListener("keydown", (event) => {
    if (event.target !== row) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectPreset(preset);
    }
  });
  return row;
}

function buildModel(model, keyword, loaded) {
  const variants = matchesModel(model, keyword)
    ? model.variants
    : model.variants.filter((preset) => matchesPreset(preset, keyword));
  if (variants.length === 0) {
    return null;
  }
  const section = create("section", "model-picker-group");
  section.setAttribute("role", "group");
  section.setAttribute("aria-label", model.label);
  const head = create("div", "model-picker-group-head");
  head.append(create("strong", "", model.label));
  head.append(create("span", "model-picker-group-count", `${variants.length} 种运行方式`));
  section.append(head);
  for (const preset of variants) {
    section.append(buildRow(preset, model.label, loaded.has(preset.id)));
  }
  return section;
}

function renderList() {
  const keyword = el.modelPickerSearch.value.trim().toLowerCase();
  const presets = availablePresets();
  const groups = groupModels(presets);
  const loaded = loadedPresetIds();
  el.modelPickerList.innerHTML = "";
  let count = 0;
  for (const model of groups) {
    const section = buildModel(model, keyword, loaded);
    if (section !== null) {
      el.modelPickerList.append(section);
      count += 1;
    }
  }
  if (count === 0) {
    const blocked = state.catalog.presets.filter((preset) => preset.usable === false);
    const engineMissing = blocked.find((preset) => preset.weightsReady === true && preset.engineReady === false);
    const activeNode = state.catalog.activeNode ?? null;
    const nodeOffline = activeNode !== null && activeNode.online === false;
    let emptyText = nodeOffline
      ? `${activeNode.name ?? "当前计算节点"}离线，模型暂不可用。`
      : state.catalog.presets.length === 0
        ? activeNode === null
          ? "模型目录尚未读取。"
          : `${activeNode.name ?? "当前计算节点"}没有可用的模型。`
        : presets.length === 0
          ? engineMissing === undefined
            ? "没有可用的模型。请先在模型管理中准备权重。"
            : `模型权重已就绪，但 ${engineMissing.channelLabel} 引擎未安装或与当前硬件不匹配。`
          : "没有匹配的模型。";
    if (!nodeOffline && !isAdmin() && presets.length === 0 && state.catalog.presets.length > 0) {
      emptyText = "没有可用的模型，请联系管理员准备模型与引擎。";
    }
    const empty = create("p", "model-picker-empty", emptyText);
    if (!nodeOffline && isAdmin() && engineMissing !== undefined) {
      const install = create("button", "primary small", "安装引擎");
      install.type = "button";
      install.addEventListener("click", () => {
        closePicker();
        void openEnginePanel();
      });
      empty.append(install);
    }
    el.modelPickerList.append(empty);
  }
}

function refresh() {
  renderTrigger();
  if (!el.modelPickerPanel.hidden) {
    renderList();
  }
}

function openPicker() {
  el.modelPickerSearch.value = "";
  el.modelPickerPanel.hidden = false;
  if (el.modelPickerBackdrop !== null) {
    el.modelPickerBackdrop.hidden = false;
  }
  el.modelPickerToggle.setAttribute("aria-expanded", "true");
  renderList();
  if (!coarsePointer.matches) {
    el.modelPickerSearch.focus();
  }
}

function closePicker() {
  if (el.modelPickerPanel.hidden) {
    return;
  }
  el.modelPickerPanel.hidden = true;
  if (el.modelPickerBackdrop !== null) {
    el.modelPickerBackdrop.hidden = true;
  }
  el.modelPickerToggle.setAttribute("aria-expanded", "false");
  el.modelPickerSearch.value = "";
}

export function startModelPicker() {
  el.modelPickerToggle.addEventListener("click", () => {
    if (el.modelPickerPanel.hidden) {
      openPicker();
    } else {
      closePicker();
    }
  });
  el.modelPickerSearch.addEventListener("input", renderList);
  el.modelPickerManage.addEventListener("click", () => {
    closePicker();
    openModelManager("base");
  });
  el.modelPickerSite.addEventListener("click", () => {
    closePicker();
    document.dispatchEvent(new CustomEvent("open-model-site"));
  });
  document.addEventListener("pointerdown", (event) => {
    if (el.modelPickerPanel.hidden) {
      return;
    }
    if (
      event.target.closest("#modelPickerPanel") !== null
      || event.target.closest("#modelPickerToggle") !== null
    ) {
      return;
    }
    closePicker();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.modelPickerPanel.hidden) {
      event.preventDefault();
      closePicker();
      el.modelPickerToggle.focus();
    }
  });
  // 触屏键盘会改变视口高度；只在桌面窗口尺寸变化时收起，避免手机弹层闪退。
  window.addEventListener("resize", () => {
    if (!coarsePointer.matches) {
      closePicker();
    }
  });
  document.addEventListener("inspector-drawer-open", closePicker);
  for (const name of ["catalog-updated", "model-selected", "loaded-models-changed", "job-state-change"]) {
    document.addEventListener(name, refresh);
  }
  document.addEventListener("view-change", (event) => {
    if (event.detail !== "create") {
      closePicker();
    }
  });
  refresh();
}
