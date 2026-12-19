// 后端状态：已装载的模型、采样器与调度器清单。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { state } from "../core/store.js";
import { syncSamplingControls } from "./sampling.js";

export async function refreshStatus() {
  try {
    const status = await getJson("/api/status");
    state.sampling = status.sampling !== null && typeof status.sampling === "object"
      ? status.sampling
      : {};
    const preset = state.catalog.presets.find((item) => item.id === state.presetId) ?? null;
    syncSamplingControls(preset, { preserveCurrent: true });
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