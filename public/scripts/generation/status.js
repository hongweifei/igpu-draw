// 后端状态：已装载的模型、采样器与调度器清单。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { state } from "../core/store.js";
import { applyModelProfileSelectors } from "../models/profiles.js";
import { makeOption } from "../core/ui.js";

// 重填下拉框时保留用户已经选中的值，首次填充时使用保存的偏好。
function fillSelect(select, names, preferred) {
  const current = select.value;
  select.innerHTML = "";
  if (names.length === 0) {
    select.append(makeOption("", "默认"));
    return;
  }
  for (const name of names) {
    select.append(makeOption(name, name));
  }
  const target = current !== "" ? current : preferred;
  if (target !== undefined && names.includes(target)) {
    select.value = target;
  }
}

export async function refreshStatus() {
  try {
    const status = await getJson("/api/status");
    state.samplers = status.samplers ?? [];
    state.schedulers = status.schedulers ?? [];
    fillSelect(el.samplerSelect, state.samplers, state.sampler || "euler");
    fillSelect(el.schedulerSelect, state.schedulers, state.scheduler || "default");
    const preset = state.catalog.presets.find((item) => item.id === state.presetId) ?? null;
    applyModelProfileSelectors(preset);
    state.loaded = status.loaded ?? {};
    document.dispatchEvent(new CustomEvent("loaded-models-changed"));
    const labels = Object.values(state.loaded)
      .filter((entry) => entry.presetId !== null)
      .map((entry) => entry.label)
      .filter((label) => label !== "");
    const engineRunning = Object.values(status.engines ?? {}).some((engine) => engine.running);
    el.backendInfo.textContent = labels.length > 0
      ? `已装载 ${labels.join(" · ")}`
      : engineRunning
        ? "引擎已启动 · 未装载模型"
        : "未装载模型";
    return status;
  } catch (error) {
    el.backendInfo.textContent = `后端无响应：${error.message}`;
    return null;
  }
}

export async function unloadAll(channel = null) {
  setStatus(channel === null ? "正在卸载全部模型" : "正在卸载模型", "");
  await postJson("/api/unload", channel === null ? {} : { channel });
  await refreshStatus();
  setStatus(channel === null ? "全部模型已卸载" : "模型已卸载", "显存已释放");
}