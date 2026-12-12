// 每个模型的默认生成参数。模型目录给出基础值，用户可为单个模型保存覆盖值。
// 配置只影响界面默认值，实际生成请求仍由当前参数组成。

import { el } from "../core/dom.js";
import { readStored, state, writeStored } from "../core/store.js";

export const MODEL_SETTINGS_KEY = "igpu-draw-model-settings";

function allProfiles() {
  const stored = readStored(MODEL_SETTINGS_KEY);
  return stored !== null && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

function integer(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function sizeValue(value, multiple, fallback, minimum) {
  const step = Math.max(1, multiple);
  return clamp(Math.round(integer(value, fallback) / step) * step, minimum, 4096);
}

function selectorValue(value) {
  return typeof value === "string" ? value.trim().slice(0, 80) : "";
}

export function normalizeModelProfile(preset, raw) {
  const steps = clamp(integer(raw.steps, preset.steps), 1, 100);
  if (Array.isArray(preset.stepsOptions) && !preset.stepsOptions.includes(steps)) {
    throw new Error(`${preset.label} 只接受 ${preset.stepsOptions.join(" 或 ")} 步`);
  }
  let width = sizeValue(raw.width, preset.sizeMultiple, preset.width, preset.minSize ?? 64);
  let height = sizeValue(raw.height, preset.sizeMultiple, preset.height, preset.minSize ?? 64);
  if (preset.fixedSize === true || (Array.isArray(preset.sizes) && !preset.sizes.includes(`${width}x${height}`))) {
    width = preset.width;
    height = preset.height;
  }
  return {
    width,
    height,
    steps,
    cfgScale: clamp(Number(raw.cfgScale) || preset.cfgScale, 0, 20),
    batchSize: clamp(integer(raw.batchSize, 1), 1, 8),
    strength: clamp(Number(raw.strength) || 0.65, 0.05, 1),
    sampler: selectorValue(raw.sampler),
    scheduler: selectorValue(raw.scheduler),
    preview: raw.preview === true,
  };
}

export function profileFor(presetId) {
  const profile = allProfiles()[presetId];
  return profile !== null && typeof profile === "object" && !Array.isArray(profile)
    ? profile
    : null;
}

export function saveModelProfile(preset, raw) {
  const profiles = allProfiles();
  profiles[preset.id] = normalizeModelProfile(preset, raw);
  writeStored(MODEL_SETTINGS_KEY, profiles);
  return profiles[preset.id];
}

export function clearModelProfile(presetId) {
  const profiles = allProfiles();
  if (profiles[presetId] === undefined) {
    return;
  }
  delete profiles[presetId];
  writeStored(MODEL_SETTINGS_KEY, profiles);
}

function setSelect(select, value) {
  if (value === "") {
    return false;
  }
  const exists = [...select.options].some((option) => option.value === value);
  if (!exists) {
    return false;
  }
  select.value = value;
  return true;
}

// 把保存的默认值带入参数面板；采样器选项尚未加载时由 refreshStatus 再补一次。
export function applyModelProfile(preset) {
  if (preset === null) {
    return false;
  }
  const profile = profileFor(preset.id);
  if (profile === null) {
    return false;
  }
  if (profile.width !== undefined) {
    el.width.value = String(profile.width);
  }
  if (profile.height !== undefined) {
    el.height.value = String(profile.height);
  }
  const minSize = preset.minSize ?? 64;
  if (Number(el.width.value) < minSize) {
    el.width.value = String(minSize);
  }
  if (Number(el.height.value) < minSize) {
    el.height.value = String(minSize);
  }
  if (preset.fixedSize === true || (Array.isArray(preset.sizes) && !preset.sizes.includes(`${el.width.value}x${el.height.value}`))) {
    el.width.value = String(preset.width);
    el.height.value = String(preset.height);
  }
  if (profile.steps !== undefined) {
    el.steps.value = String(profile.steps);
  }
  if (profile.cfgScale !== undefined) {
    el.cfg.value = String(profile.cfgScale);
  }
  if (profile.batchSize !== undefined) {
    el.count.value = String(profile.batchSize);
  }
  if (profile.strength !== undefined) {
    el.denoisingStrength.value = String(profile.strength);
  }
  if (typeof profile.preview === "boolean") {
    el.previewEnabled.checked = profile.preview;
  }
  setSelect(el.samplerSelect, profile.sampler ?? "");
  setSelect(el.schedulerSelect, profile.scheduler ?? "");
  return true;
}

// 后端返回采样器清单后，重新应用模型保存的采样器与调度器。
export function applyModelProfileSelectors(preset) {
  if (preset === null) {
    return;
  }
  const profile = profileFor(preset.id);
  if (profile === null) {
    return;
  }
  setSelect(el.samplerSelect, profile.sampler ?? "");
  setSelect(el.schedulerSelect, profile.scheduler ?? "");
}
