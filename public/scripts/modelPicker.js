// 顶栏模型选择器：搜索、切换、装载与卸载可运行模型。

import { el, setStatus } from "./dom.js";
import { loadModelById } from "./generator.js";
import { openModelManager } from "./models/manager.js";
import { unloadAll } from "./status.js";
import { currentPreset, state } from "./store.js";
import { create } from "./ui.js";

function loadedPresetIds() {
  return new Set(
    Object.values(state.loaded ?? {})
      .map((entry) => entry.presetId)
      .filter((id) => typeof id === "string" && id !== ""),
  );
}

function matches(preset, keyword) {
  if (keyword === "") {
    return true;
  }
  return [preset.label, preset.note, preset.channelLabel, preset.family, preset.recipe]
    .filter((value) => typeof value === "string")
    .some((value) => value.toLowerCase().includes(keyword));
}

function renderTrigger() {
  const preset = currentPreset();
  el.modelPickerName.textContent = preset === null ? "没有可用模型" : preset.label;
  el.modelPickerName.title = preset === null ? "" : `${preset.label} · ${preset.note}`;
  el.channelBadge.textContent = preset === null ? "—" : preset.channelLabel;
  el.channelBadge.title = preset === null ? "" : preset.note;
}

function selectPreset(preset) {
  el.modelSelect.value = preset.id;
  el.modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
  closePicker();
}

function startLoad(preset) {
  if (state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再装载模型");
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

function buildRow(preset, loaded) {
  const selected = preset.id === state.presetId;
  const row = create("div", "model-picker-row");
  row.tabIndex = 0;
  row.setAttribute("role", "option");
  row.setAttribute("aria-selected", String(selected));
  row.classList.toggle("selected", selected);
  row.title = preset.note;

  const copy = create("span", "model-picker-copy");
  copy.append(create("span", "model-picker-item-name", preset.label));
  const details = [
    preset.channelLabel,
    `${preset.steps} 步`,
    `${preset.width}×${preset.height}`,
    preset.custom === true ? "自定义" : "",
  ].filter((value) => value !== "");
  copy.append(create("span", "model-picker-meta", details.join(" · ")));
  row.append(copy);

  const stateText = [selected ? "当前" : "", loaded ? "已装载" : ""].filter((value) => value !== "").join(" · ");
  const status = create("span", stateText === "" ? "model-picker-state" : "model-picker-state ready", stateText);
  row.append(status);

  const action = create("button", loaded ? "ghost tiny danger-text model-picker-action" : "ghost tiny model-picker-action", loaded ? "卸载" : "装载");
  action.type = "button";
  action.disabled = state.busy;
  action.title = loaded ? `卸载 ${preset.label}` : `装载 ${preset.label}`;
  action.addEventListener("click", (event) => {
    event.stopPropagation();
    if (loaded) {
      void unloadPreset(preset, action);
    } else {
      startLoad(preset);
    }
  });
  row.append(action);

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

function renderList() {
  const keyword = el.modelPickerSearch.value.trim().toLowerCase();
  const visible = state.catalog.presets.filter((preset) => matches(preset, keyword));
  const loaded = loadedPresetIds();
  el.modelPickerList.innerHTML = "";
  if (visible.length === 0) {
    el.modelPickerList.append(
      create("p", "model-picker-empty", state.catalog.presets.length === 0 ? "模型目录尚未读取。" : "没有匹配的模型。"),
    );
    return;
  }
  for (const preset of visible) {
    el.modelPickerList.append(buildRow(preset, loaded.has(preset.id)));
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
  el.modelPickerToggle.setAttribute("aria-expanded", "true");
  renderList();
  el.modelPickerSearch.focus();
}

function closePicker() {
  if (el.modelPickerPanel.hidden) {
    return;
  }
  el.modelPickerPanel.hidden = true;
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
    if (!el.modelPickerPanel.hidden && event.target.closest("#modelPicker") === null) {
      closePicker();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.modelPickerPanel.hidden) {
      event.preventDefault();
      closePicker();
      el.modelPickerToggle.focus();
    }
  });
  window.addEventListener("resize", closePicker);
  for (const name of ["catalog-updated", "model-selected", "loaded-models-changed", "job-state-change"]) {
    document.addEventListener(name, refresh);
  }
  refresh();
}
