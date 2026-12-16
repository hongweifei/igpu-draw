// AI 助手设置面板：表单渲染、选项加载与保存。
//
// 设置的读取与校验在 settings-store.js；面板只负责当前表单状态与反馈。

import { el, setStatus } from "../core/dom.js";
import { ASSISTANT_KEY, removeStored, state, writeStored } from "../core/store.js";
import { selectModelPreset } from "../generation/catalog/model-select.js";
import { openModelManager } from "../models/manager.js";
import { closeSettings, isSettingsSection, registerSettingsSection, showSettings } from "../settings/index.js";
import {
  assistantOnlineModels,
  onlineModelById,
  onlineModelCapabilities,
  onlineModelLabel,
  loadOnlineOptions,
} from "../models/online-options.js";
import { assistantImagePresets, assistantSettingsIssue, storedSettings } from "./settings-store.js";

let previousFocus = null;

function formSettings() {
  return {
    onlineModelId: el.assistantOnlineModel.value,
    imagePresetId: el.assistantImageModel.value,
    style: ["auto", "tags", "natural"].includes(el.assistantPromptStyle.value)
      ? el.assistantPromptStyle.value
      : "auto",
    toolMode: el.assistantToolMode.value === "confirm" ? "confirm" : "auto",
    web: el.assistantWebEnabled.checked === true,
    read: el.assistantReadEnabled.checked === true,
  };
}

function clearError() {
  el.assistantError.hidden = true;
  el.assistantError.textContent = "";
  el.assistantOnlineModel.removeAttribute("aria-invalid");
}

function showError(message, field) {
  el.assistantError.textContent = message;
  el.assistantError.hidden = false;
  if (field !== null) {
    field.setAttribute("aria-invalid", "true");
  }
}

function focusField(field) {
  field.focus();
}

function updateCapabilities() {
  const resolved = onlineModelById(el.assistantOnlineModel.value);
  if (resolved === null) {
    el.assistantModelCapabilities.textContent = assistantOnlineModels().length === 0
      ? "没有可用的在线模型。请先在模型管理中新增。"
      : "请选择一个支持文本输入与输出的在线模型。";
    el.assistantContext.textContent = "";
    return;
  }
  el.assistantModelCapabilities.textContent = onlineModelCapabilities(resolved.model);
  el.assistantContext.textContent = `${resolved.provider.name} · ${onlineModelLabel(resolved.model)}`;
}

function renderModelOptions(settings) {
  const models = assistantOnlineModels();
  const groups = new Map();
  for (const model of models) {
    const group = groups.get(model.providerId) ?? { name: model.providerName, models: [] };
    group.models.push(model);
    groups.set(model.providerId, group);
  }
  el.assistantOnlineModel.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = models.length === 0 ? "没有可用的在线模型" : "请选择在线模型";
  el.assistantOnlineModel.append(placeholder);
  for (const group of groups.values()) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group.name;
    for (const model of group.models) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = onlineModelLabel(model);
      optgroup.append(option);
    }
    el.assistantOnlineModel.append(optgroup);
  }
  const stored = models.some((model) => model.id === settings.onlineModelId);
  el.assistantOnlineModel.value = stored ? settings.onlineModelId : "";
  updateCapabilities();
}

function renderImageOptions(settings) {
  const presets = assistantImagePresets();
  const groups = new Map();
  for (const preset of presets) {
    const label = preset.channelLabel;
    const group = groups.get(label) ?? [];
    group.push(preset);
    groups.set(label, group);
  }
  el.assistantImageModel.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = presets.length === 0 ? "没有可用的图像模型" : "请选择图像模型";
  el.assistantImageModel.append(placeholder);
  for (const [label, items] of groups) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = label;
    for (const preset of items) {
      const option = document.createElement("option");
      option.value = preset.id;
      option.textContent = preset.label;
      optgroup.append(option);
    }
    el.assistantImageModel.append(optgroup);
  }
  el.assistantImageModel.value = presets.some((preset) => preset.id === settings.imagePresetId)
    ? settings.imagePresetId
    : "";
}

function fillForm(settings) {
  el.assistantPromptStyle.value = settings.style;
  el.assistantToolMode.value = settings.toolMode;
  el.assistantWebEnabled.checked = settings.web !== false;
  el.assistantReadEnabled.checked = settings.read !== false;
  renderModelOptions(settings);
  renderImageOptions(settings);
  clearError();
}

async function refreshOptions(settings) {
  el.assistantModelCapabilities.textContent = "正在读取在线模型…";
  try {
    await loadOnlineOptions();
    renderModelOptions(settings);
  } catch (error) {
    el.assistantModelCapabilities.textContent = `读取在线模型失败：${error.message}`;
    showError(`读取在线模型失败：${error.message}`, null);
  }
  renderImageOptions(formSettings());
}

export function openAssistantSettings(message = "", field = null) {
  previousFocus = document.activeElement;
  const settings = storedSettings();
  fillForm(settings);
  showSettings("assistant");
  if (message !== "") {
    showError(message, field);
  }
  void refreshOptions(settings);
  if (!window.matchMedia("(pointer: coarse)").matches) {
    (field ?? el.assistantOnlineModel).focus();
  }
}

function hideAssistantSettings() {
  closeSettings();
  clearError();
  const target = previousFocus !== null && previousFocus.isConnected && previousFocus.disabled !== true
    ? previousFocus
    : null;
  previousFocus = null;
  if (target !== null) {
    target.focus();
  }
}

async function saveAssistantSettings() {
  const settings = formSettings();
  const issue = assistantSettingsIssue(settings);
  if (issue !== null) {
    showError(issue.message, issue.field);
    focusField(issue.field);
    return;
  }
  writeStored(ASSISTANT_KEY, settings);
  const resolved = onlineModelById(settings.onlineModelId);
  const preset = assistantImagePresets().find((item) => item.id === settings.imagePresetId);
  if (preset !== undefined && state.presetId !== preset.id) {
    selectModelPreset(preset.id);
  }
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: settings }));
  hideAssistantSettings();
  setStatus(
    "助手设置已保存",
    [resolved === null ? "" : onlineModelLabel(resolved.model), preset?.label ?? ""].filter((item) => item !== "").join(" · "),
  );
}

async function clearAssistantSettings() {
  removeStored(ASSISTANT_KEY);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: null }));
  el.assistantToolMode.value = "auto";
  el.assistantWebEnabled.checked = true;
  el.assistantReadEnabled.checked = true;
  el.assistantOnlineModel.value = "";
  el.assistantImageModel.value = "";
  el.assistantPromptStyle.value = "auto";
  hideAssistantSettings();
  setStatus("助手设置已清除", "");
}

export function startAssistantSettings() {
  el.assistantCancel.addEventListener("click", hideAssistantSettings);
  el.assistantForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveAssistantSettings();
  });
  el.assistantManageModels.addEventListener("click", () => {
    openModelManager("online");
  });
  el.assistantClear.addEventListener("click", () => void clearAssistantSettings());
  el.assistantOnlineModel.addEventListener("change", () => {
    clearError();
    updateCapabilities();
  });
  el.assistantImageModel.addEventListener("change", () => {
    clearError();
  });
  el.assistantPromptStyle.addEventListener("change", () => {
    clearError();
  });
  document.addEventListener("online-options-changed", () => {
    if (isSettingsSection("assistant")) {
      renderModelOptions(formSettings());
    }
  });
  document.addEventListener("model-catalog-changed", () => {
    if (isSettingsSection("assistant")) {
      renderImageOptions(formSettings());
    }
  });
  document.addEventListener("catalog-updated", () => {
    if (isSettingsSection("assistant")) {
      renderImageOptions(formSettings());
    }
  });
  registerSettingsSection("assistant", () => {
    const settings = storedSettings();
    fillForm(settings);
    void refreshOptions(settings);
  });
}
