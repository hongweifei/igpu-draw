// 通道/模型切换后的提示、控件与 LoRA 清单同步。
import { el, setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import { loadLoras } from "../../loras/load.js";
import { renderLoras } from "../../loras/panel.js";
import { resolveChannel } from "./channels.js";
import { renderChannelBadge } from "./model-select.js";
import { renderNotice } from "./notice.js";
import { renderSizeChips, syncControls } from "./controls.js";

function channelModelId() {

  const preset = currentPreset();
  if (preset === null || preset.npu === null || preset.npu === undefined) {
    return "";
  }
  if (state.references.length > 0) {
    return preset.npu.editModel ?? preset.npu.model ?? "";
  }
  return preset.npu.model ?? "";
}

let loraSyncTicket = 0;

// 通道或模型变化后同步提示、控件与 LoRA 清单。
// 不支持 LoRA 的模型立即清空已选条目；支持 LoRA 的模型先确认已选条目
// 仍在该通道与模型的清单里，确认完成前禁用生成。
export async function syncChannel() {
  const preset = currentPreset();
  const channel = resolveChannel();
  const model = channel === "npu" ? channelModelId() : "";
  const presetId = preset?.id ?? "";
  const switched = channel !== state.loraChannel || model !== state.loraModel || presetId !== state.loraPreset;
  const ticket = ++loraSyncTicket;
  const limit = preset === null ? 0 : (preset.loraLimit ?? 0);
  renderChannelBadge();
  if (preset !== null) {
    el.width.step = String(preset.sizeMultiple);
    el.height.step = String(preset.sizeMultiple);
  }
  if (limit === 0 && state.loras.length > 0) {
    const labels = state.loras.map((entry) => entry.label);
    state.loras = [];
    writeSettings();
    renderLoras();
    setStatus(
      "当前模型不支持 LoRA",
      labels.length <= 2 ? `已移除 ${labels.join("、")}` : `已移除 ${labels.slice(0, 2).join("、")} 等 ${labels.length} 个`,
    );
  }
  if (switched) {
    state.loraChecking = channel !== null && limit > 0 && state.loras.length > 0;
  }
  renderNotice();
  syncControls();
  if (!switched) {
    return;
  }
  try {
    await loadLoras(channel, model, { scopeChanged: true });
  } finally {
    if (ticket === loraSyncTicket) {
      syncControls();
    }
  }
}

document.addEventListener("loras-settled", () => {
  state.loraChecking = false;
  renderNotice();
  syncControls();
});

// 强制重读当前通道的 LoRA 清单。
export async function refreshLoras() {
  const channel = resolveChannel();
  return loadLoras(channel, channel === "npu" ? channelModelId() : "", { refresh: true });
}

// 参数变化后统一刷新尺寸高亮、提示与控件状态。
export function syncUi() {
  renderSizeChips();
  renderNotice();
  syncControls();
}
