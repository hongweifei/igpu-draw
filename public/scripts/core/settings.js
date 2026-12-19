// 界面参数的本地持久化。
//
// 可持久化字段集中在一个表里，写入与恢复按同一份定义执行，
// 新增参数时只需要补一条字段或一个状态校验。

import { el } from "./dom.js";
import { clampLoraWeight } from "./lora-weight.js";
import { INSPECTOR_TABS, MODES, STORAGE_KEY, WORKSPACE_VIEWS, readStored, state, writeStored } from "./store.js";

const FORM_FIELDS = [
  { key: "width", element: "width" },
  { key: "height", element: "height" },
  { key: "steps", element: "steps" },
  { key: "cfg", element: "cfg" },
  { key: "count", element: "count" },
  { key: "seed", element: "seed" },
  { key: "randomSeed", element: "randomSeedMode", kind: "checked", fallback: true },
  { key: "prompt", element: "prompt" },
  { key: "negativePrompt", element: "negativePrompt" },
  { key: "strength", element: "denoisingStrength" },
  { key: "preview", element: "previewEnabled", kind: "checked" },
  { key: "autoNsfw", element: "autoNsfw", kind: "checked" },
];

function readForm() {
  const values = {};
  for (const field of FORM_FIELDS) {
    values[field.key] = field.kind === "checked" ? el[field.element].checked : el[field.element].value;
  }
  return values;
}

function restoreForm(settings) {
  for (const field of FORM_FIELDS) {
    const value = settings[field.key];
    if (value === undefined) {
      if (field.kind === "checked" && field.fallback !== undefined) {
        el[field.element].checked = field.fallback;
      }
      continue;
    }
    if (field.kind === "checked") {
      if (typeof value === "boolean") {
        el[field.element].checked = value;
      }
      continue;
    }
    el[field.element].value = value;
  }
}

function restoreState(settings) {
  if (typeof settings.mode === "string" && MODES[settings.mode] !== undefined) {
    state.mode = settings.mode;
  }
  if (typeof settings.inspectorHidden === "boolean") {
    state.inspectorHidden = settings.inspectorHidden;
  }
  if (typeof settings.inspectorTab === "string" && INSPECTOR_TABS.includes(settings.inspectorTab)) {
    state.inspectorTab = settings.inspectorTab;
  }
  if (typeof settings.view === "string" && WORKSPACE_VIEWS.includes(settings.view)) {
    state.view = settings.view;
  }
  if (typeof settings.presetId === "string") {
    state.presetId = settings.presetId;
  }
  state.sampler = typeof settings.sampler === "string" ? settings.sampler : "";
  state.scheduler = typeof settings.scheduler === "string" ? settings.scheduler : "";
}

function restoreLoras(value) {
  if (!Array.isArray(value)) {
    return;
  }
  state.loras = value
    .filter((item) => item !== null && typeof item === "object" && typeof item.id === "string" && item.id !== "")
    .map((item) => ({
      id: item.id,
      label: typeof item.label === "string" && item.label !== "" ? item.label : item.id,
      weight: clampLoraWeight(item.weight),
      file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
      trigger: typeof item.trigger === "string" ? item.trigger : "",
    }));
}

function restoreLoraWeights(value) {
  if (value === null || typeof value !== "object") {
    return;
  }
  for (const [key, weight] of Object.entries(value)) {
    if (typeof weight === "number" && Number.isFinite(weight)) {
      state.loraWeights[key] = clampLoraWeight(weight);
    }
  }
}

export function writeSettings() {
  if (!el.samplerSelect.disabled) {
    state.sampler = el.samplerSelect.value;
  }
  if (!el.schedulerSelect.disabled) {
    state.scheduler = el.schedulerSelect.value;
  }
  writeStored(STORAGE_KEY, {
    presetId: state.presetId,
    mode: state.mode,
    ...readForm(),
    sampler: state.sampler,
    scheduler: state.scheduler,
    loras: state.loras,
    loraWeights: state.loraWeights,
    inspectorHidden: state.inspectorHidden,
    inspectorTab: state.inspectorTab,
    view: state.view,
  });
}

export function restoreSettings() {
  const settings = readStored(STORAGE_KEY);
  if (settings === null) {
    return;
  }
  restoreState(settings);
  restoreForm(settings);
  restoreLoras(settings.loras);
  restoreLoraWeights(settings.loraWeights);
}
