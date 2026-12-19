// 模型目录读取、模型下拉选择、通道徽标与预设默认值。
import { getJson } from "../../core/api.js";
import { el, setService, setStatus } from "../../core/dom.js";
import { availablePresets, currentPreset, state } from "../../core/store.js";
import { makeOption } from "../../core/ui.js";
import { applyModelProfile } from "../../models/profiles.js";
import { channelNote } from "./channels.js";
import { syncSamplingControls } from "../sampling.js";

export async function loadCatalog() {

  setStatus("正在读取模型目录", "");
  try {
    const payload = await getJson("/api/catalog");
    state.catalog = payload;
    setService(true, `后端就绪 · ${availablePresets().length} 个可用模型`);
    const changed = renderModelSelect();
    el.backendInfo.textContent = payload.backend?.modelDir ?? "";
    setStatus("就绪", `模型目录 ${payload.backend?.modelDir ?? ""}`);
    document.dispatchEvent(new CustomEvent("catalog-updated"));
    return changed;
  } catch (error) {
    state.catalog = { presets: [], channels: [], backend: {} };
    setService(false, "后端未就绪");
    renderModelSelect();
    setStatus("无法连接后端", error.message);
    document.dispatchEvent(new CustomEvent("catalog-updated"));
    return false;
  }
}

// 重绘模型下拉框；返回选中的模型是否发生变化。
function renderModelSelect() {
  const previous = state.presetId;
  const presets = availablePresets();
  el.modelSelect.innerHTML = "";
  if (presets.length === 0) {
    el.modelSelect.append(makeOption("", "没有可用的模型"));
    state.presetId = "";
    return previous !== state.presetId;
  }
  for (const preset of presets) {
    el.modelSelect.append(makeOption(preset.id, `${preset.label} · ${preset.note}`));
  }
  if (!presets.some((preset) => preset.id === state.presetId)) {
    state.presetId = presets[0].id;
  }
  el.modelSelect.value = state.presetId;
  return previous !== state.presetId;
}

export function selectModelPreset(id) {
  if (!availablePresets().some((preset) => preset.id === id)) {
    return false;
  }
  el.modelSelect.value = id;
  el.modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// 顶栏显示当前模型生效的通道。
export function renderChannelBadge() {
  const preset = currentPreset();
  el.channelBadge.textContent = preset === null ? "—" : preset.channelLabel;
  el.channelBadge.title = preset === null ? "" : channelNote(preset.channel);
}

// 启动时已经有目录和全局设置，只补当前模型的覆盖值。
export function applyCurrentModelProfile() {
  const preset = currentPreset();
  const applied = applyModelProfile(preset);
  syncSamplingControls(preset);
  return applied;
}

// 切换模型时把默认值带到参数面板。
export function applyPresetDefaults() {
  const preset = currentPreset();
  if (preset === null) {
    return;
  }
  if (preset.requiresReference === true) {
    state.mode = "edits";
  } else if ((preset.referenceLimit ?? 0) === 0 && state.mode !== "generations") {
    state.mode = "generations";
  } else if (state.mode === "inpaint" && preset.mask !== true) {
    state.mode = "generations";
  }
  el.width.value = preset.width;
  el.height.value = preset.height;
  el.width.step = String(preset.sizeMultiple);
  el.height.step = String(preset.sizeMultiple);
  el.steps.value = preset.steps;
  el.cfg.value = preset.cfgScale;
  if (preset.fixedBatch === true) {
    el.count.value = "1";
  }
  applyModelProfile(preset);
  syncSamplingControls(preset);
  renderChannelBadge();
}

