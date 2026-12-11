// 界面参数的本地持久化。

import { el } from "./dom.js";
import { INSPECTOR_TABS, MODES, STORAGE_KEY, WORKSPACE_VIEWS, readStored, state, writeStored } from "./store.js";

export function writeSettings() {
  writeStored(STORAGE_KEY, {
    presetId: state.presetId,
    mode: state.mode,
    width: el.width.value,
    height: el.height.value,
    steps: el.steps.value,
    cfg: el.cfg.value,
    count: el.count.value,
    seed: el.seed.value,
    randomSeed: el.randomSeedMode.checked,
    prompt: el.prompt.value,
    negativePrompt: el.negativePrompt.value,
    sampler: el.samplerSelect.value || state.sampler,
    scheduler: el.schedulerSelect.value || state.scheduler,
    strength: el.denoisingStrength.value,
    preview: el.previewEnabled.checked,
    autoNsfw: el.autoNsfw.checked,
    loras: state.loras,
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
  if (settings.width !== undefined) {
    el.width.value = settings.width;
  }
  if (settings.height !== undefined) {
    el.height.value = settings.height;
  }
  if (settings.steps !== undefined) {
    el.steps.value = settings.steps;
  }
  if (settings.cfg !== undefined) {
    el.cfg.value = settings.cfg;
  }
  if (settings.count !== undefined) {
    el.count.value = settings.count;
  }
  if (typeof settings.randomSeed === "boolean") {
    el.randomSeedMode.checked = settings.randomSeed;
  } else {
    el.randomSeedMode.checked = true;
  }
  if (settings.seed !== undefined) {
    el.seed.value = settings.seed;
  }
  if (settings.prompt !== undefined) {
    el.prompt.value = settings.prompt;
  }
  if (settings.negativePrompt !== undefined) {
    el.negativePrompt.value = settings.negativePrompt;
  }
  if (settings.strength !== undefined) {
    el.denoisingStrength.value = settings.strength;
  }
  if (typeof settings.preview === "boolean") {
    el.previewEnabled.checked = settings.preview;
  }
  if (typeof settings.autoNsfw === "boolean") {
    el.autoNsfw.checked = settings.autoNsfw;
  }
  state.sampler = typeof settings.sampler === "string" ? settings.sampler : "";
  state.scheduler = typeof settings.scheduler === "string" ? settings.scheduler : "";
  if (Array.isArray(settings.loras)) {
    state.loras = settings.loras
      .filter((item) => item !== null && typeof item === "object" && typeof item.id === "string" && item.id !== "")
      .map((item) => ({
        id: item.id,
        label: typeof item.label === "string" && item.label !== "" ? item.label : item.id,
        weight: typeof item.weight === "number" && Number.isFinite(item.weight)
          ? Math.min(2, Math.max(0.1, item.weight))
          : 1,
        file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
        trigger: typeof item.trigger === "string" ? item.trigger : "",
      }));
  }
}