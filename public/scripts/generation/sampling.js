// 当前模型的采样器与调度器选项：按通道选项、模型默认值与保存的个人覆盖值填充。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";
import { makeOption } from "../core/ui.js";
import { profileFor } from "../models/profiles.js";

function names(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return [...new Set(value.filter((name) => typeof name === "string" && name !== ""))];
}

export function samplingForPreset(preset) {
  if (preset === null || typeof preset !== "object") {
    return {
      samplers: [],
      schedulers: [],
      samplerEditable: false,
      schedulerEditable: false,
      defaultSampler: "",
      defaultScheduler: "",
    };
  }
  const entry = state.sampling !== null && typeof state.sampling === "object"
    ? state.sampling[preset.channel]
    : null;
  const samplers = names(entry?.samplers);
  const schedulers = names(entry?.schedulers);
  const samplerEditable = preset.samplerEditable === true;
  const schedulerEditable = preset.schedulerEditable === true;
  const defaultSampler = typeof preset.sampler === "string" ? preset.sampler : "";
  const defaultScheduler = typeof preset.scheduler === "string" ? preset.scheduler : "";
  if (samplerEditable && defaultSampler !== "" && !samplers.includes(defaultSampler)) {
    samplers.unshift(defaultSampler);
  }
  if (schedulerEditable && defaultScheduler !== "" && !schedulers.includes(defaultScheduler)) {
    schedulers.unshift(defaultScheduler);
  }
  return {
    samplers,
    schedulers,
    samplerEditable,
    schedulerEditable,
    defaultSampler,
    defaultScheduler,
  };
}

function fillSamplingSelect(select, { options, editable, preferred, preserveCurrent }) {
  const current = select.value;
  const initialized = select.dataset.samplingReady === "true";
  select.innerHTML = "";
  if (!editable) {
    select.append(makeOption("", "固定"));
    select.value = "";
    select.disabled = true;
    select.dataset.samplingReady = "true";
    return;
  }
  const fallback = makeOption("", "默认");
  select.append(fallback);
  for (const name of options) {
    select.append(makeOption(name, name));
  }
  const keep = preserveCurrent && initialized && (current === "" || options.includes(current));
  const selected = keep ? current : preferred !== "" && options.includes(preferred) ? preferred : "";
  select.value = selected;
  select.disabled = options.length === 0;
  select.dataset.samplingReady = "true";
}

export function syncSamplingControls(preset, { preserveCurrent = false } = {}) {
  const capability = samplingForPreset(preset);
  const profile = preset === null ? null : profileFor(preset.id);
  const profileSampler = profile !== null && typeof profile.sampler === "string" ? profile.sampler : null;
  const profileScheduler = profile !== null && typeof profile.scheduler === "string" ? profile.scheduler : null;
  const preferredSampler = profileSampler !== null
    ? (profileSampler === "" || capability.samplers.includes(profileSampler)
        ? profileSampler
        : capability.defaultSampler)
    : capability.defaultSampler !== ""
      ? capability.defaultSampler
      : capability.samplers.includes(state.sampler) ? state.sampler : "";
  const preferredScheduler = profileScheduler !== null
    ? (profileScheduler === "" || capability.schedulers.includes(profileScheduler)
        ? profileScheduler
        : capability.defaultScheduler)
    : capability.defaultScheduler !== ""
      ? capability.defaultScheduler
      : capability.schedulers.includes(state.scheduler) ? state.scheduler : "";

  fillSamplingSelect(el.samplerSelect, {
    options: capability.samplers,
    editable: capability.samplerEditable,
    preferred: preferredSampler,
    preserveCurrent,
  });
  fillSamplingSelect(el.schedulerSelect, {
    options: capability.schedulers,
    editable: capability.schedulerEditable,
    preferred: preferredScheduler,
    preserveCurrent,
  });
  state.samplers = capability.samplerEditable ? [...capability.samplers] : [];
  state.schedulers = capability.schedulerEditable ? [...capability.schedulers] : [];
  el.samplerSelect.title = capability.samplerEditable
    ? "选择当前模型的采样器"
    : "当前模型不支持调整采样器";
  el.schedulerSelect.title = capability.schedulerEditable
    ? "选择当前模型的调度器"
    : "当前模型不支持调整调度器";
}
