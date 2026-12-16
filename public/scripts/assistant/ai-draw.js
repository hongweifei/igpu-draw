// AI 帮画：对话操作工作台，并使用手动选定的图像模型。
//
// 状态与聊天记录在 draw-state.js，渲染在 draw-view.js，附件在 draw-attachments.js，
// 流式请求在 draw-stream.js，动作执行在 actions/executor.js；本模块负责打开关闭与配置刷新。

import { el } from "../core/dom.js";
import { CHAT_KEY, currentPreset, removeStored, state } from "../core/store.js";
import { selectModelPreset } from "../generation/catalog/model-select.js";
import { loadOnlineOptions } from "../models/online-options.js";
import { confirmAction, cancelAction } from "./actions/executor.js";
import {
  addCandidates,
  clearCandidates,
  filterCandidates,
  openAssistantLibrary,
  renderCandidates,
  renderContext,
  selectedImagePreset,
} from "./draw-attachments.js";
import { drawState, restoreChat, revokeMessageMedia, STYLE_OPTIONS, coarsePointer } from "./draw-state.js";
import { sendMessage } from "./draw-stream.js";
import { clearError, renderChat, showError, updateContextUsage } from "./draw-view.js";
import { openAssistantSettings } from "./settings.js";
import {
  assistantConfigured,
  assistantImagePresets,
  assistantSettings,
  updateAssistantImageModel,
  updateAssistantStyle,
} from "./settings-store.js";
import { createPicker } from "./select.js";

const hooks = {
  rerender: () => renderChat(hooks),
  closeAssistant: closeAiDraw,
  confirmAction: (result, call) => confirmAction(result, call, hooks),
  cancelAction: (result, call) => cancelAction(result, call, hooks),
};

function renderImageModelOptions() {
  if (drawState.imagePicker === null) {
    return;
  }
  const settings = assistantSettings();
  const presets = assistantImagePresets();
  drawState.imagePicker.setOptions(
    presets.map((preset) => ({
      value: preset.id,
      label: preset.label,
      group: preset.channelLabel,
      meta: preset.note,
    })),
    presets.some((preset) => preset.id === settings.imagePresetId) ? settings.imagePresetId : "",
  );
}

function applyImagePreset(preset) {
  if (preset === null || preset.id === state.presetId) {
    return;
  }
  selectModelPreset(preset.id);
}

function refreshConfig() {
  const current = currentPreset();
  let settings = assistantSettings();
  if (
    current !== null
    && assistantImagePresets().some((preset) => preset.id === current.id)
    && settings.imagePresetId !== current.id
  ) {
    updateAssistantImageModel(current.id);
    settings = assistantSettings();
  }
  filterCandidates(settings);
  drawState.stylePicker?.setValue(["auto", "tags", "natural"].includes(settings.style) ? settings.style : "auto");
  renderImageModelOptions();
  el.aiDrawSettings.textContent = assistantConfigured() ? "助手设置" : "配置助手";
  renderContext();
  if (drawState.messages.length === 0) {
    renderChat(hooks);
  }
}

function openAiDraw() {
  drawState.previousFocus = document.activeElement;
  clearError();
  renderCandidates();
  renderContext();
  refreshConfig();
  renderChat(hooks);
  el.aiDrawOverlay.hidden = false;
  if (!coarsePointer.matches) {
    el.aiDrawInput.focus();
  }
  void loadOnlineOptions().then(refreshConfig).catch((error) => showError(error.message));
}

export function closeAiDraw() {
  if (el.aiDrawOverlay.hidden) {
    return;
  }
  el.aiDrawOverlay.hidden = true;
  clearError();
  if (drawState.previousFocus !== null && drawState.previousFocus.isConnected) {
    drawState.previousFocus.focus();
  }
  drawState.previousFocus = null;
}

function resetChat() {
  if (drawState.busy) {
    return;
  }
  revokeMessageMedia();
  drawState.messages = [];
  removeStored(CHAT_KEY);
  updateContextUsage(null);
  drawState.streaming = null;
  drawState.streamNodes = null;
  clearCandidates();
  el.aiDrawInput.value = "";
  el.aiDrawInput.style.height = "";
  clearError();
  renderContext();
  refreshConfig();
  renderChat(hooks);
  if (!coarsePointer.matches) {
    el.aiDrawInput.focus();
  }
}

export function startAiDraw() {
  restoreChat();
  el.aiDrawOpen.addEventListener("click", openAiDraw);
  el.aiDrawClose.addEventListener("click", closeAiDraw);
  el.aiDrawReset.addEventListener("click", resetChat);
  el.aiDrawSettings.addEventListener("click", () => {
    openAssistantSettings();
  });
  drawState.stylePicker = createPicker({
    root: el.aiDrawStylePicker,
    trigger: el.aiDrawStyleToggle,
    value: el.aiDrawStyleValue,
    panel: el.aiDrawStylePanel,
    emptyLabel: "自动",
    onChange: (style) => {
      updateAssistantStyle(style);
    },
  });
  drawState.stylePicker.setOptions(STYLE_OPTIONS, assistantSettings().style);
  drawState.imagePicker = createPicker({
    root: el.aiDrawImagePicker,
    trigger: el.aiDrawImageToggle,
    value: el.aiDrawImageValue,
    panel: el.aiDrawImagePanel,
    emptyLabel: "选择图像模型",
    onChange: (presetId) => {
      updateAssistantImageModel(presetId);
      applyImagePreset(selectedImagePreset());
      renderContext();
    },
  });
  renderImageModelOptions();
  el.aiDrawLibrary.addEventListener("click", openAssistantLibrary);
  el.aiDrawAttach.addEventListener("click", () => {
    el.aiDrawMedia.click();
  });
  el.aiDrawMedia.addEventListener("change", () => {
    const files = Array.from(el.aiDrawMedia.files ?? []);
    if (files.length > 0) {
      addCandidates(files);
    }
    el.aiDrawMedia.value = "";
  });
  el.aiDrawOverlay.addEventListener("click", (event) => {
    if (event.target === el.aiDrawOverlay) {
      closeAiDraw();
    }
  });
  el.aiDrawForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void sendMessage(hooks);
  });
  el.aiDrawInput.addEventListener("input", () => {
    el.aiDrawInput.style.height = "auto";
    el.aiDrawInput.style.height = `${Math.min(el.aiDrawInput.scrollHeight, 150)}px`;
  });
  el.aiDrawInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendMessage(hooks);
    }
  });
  document.addEventListener("assistant-settings-changed", refreshConfig);
  document.addEventListener("online-options-changed", refreshConfig);
  document.addEventListener("catalog-updated", refreshConfig);
  document.addEventListener("model-selected", refreshConfig);
}
