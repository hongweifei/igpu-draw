// AI 助手设置：从统一外部模型配置中选择模型，并设置提示词格式与绘图执行方式。

import { el, setStatus } from "../core/dom.js";
import { ASSISTANT_KEY, readStored, removeStored, writeStored } from "../core/store.js";
import { openModelManager } from "../models/manager.js";
import {
  assistantExternalModels,
  externalModelById,
  externalModelCapabilities,
  externalModelLabel,
  loadExternalOptions,
} from "../models/external-options.js";

let previousFocus = null;

function storedSettings() {
  const stored = readStored(ASSISTANT_KEY);
  if (stored === null || typeof stored !== "object") {
    return { externalModelId: "", style: "natural", toolMode: "auto" };
  }
  return {
    externalModelId: typeof stored.externalModelId === "string" ? stored.externalModelId.trim() : "",
    style: stored.style === "tags" ? "tags" : "natural",
    toolMode: stored.toolMode === "confirm" ? "confirm" : "auto",
  };
}

function formSettings() {
  return {
    externalModelId: el.assistantExternalModel.value,
    style: el.assistantPromptStyle.value === "tags" ? "tags" : "natural",
    toolMode: el.assistantToolMode.value === "confirm" ? "confirm" : "auto",
  };
}

export function assistantSettings() {
  return storedSettings();
}

export function assistantSettingsIssue(settings) {
  if (settings.externalModelId === "") {
    return { field: el.assistantExternalModel, message: "请选择外部模型。" };
  }
  const resolved = externalModelById(settings.externalModelId);
  if (resolved === null) {
    return { field: el.assistantExternalModel, message: "选择的外部模型不存在，请重新选择。" };
  }
  if (!resolved.model.input.includes("text") || !resolved.model.output.includes("text")) {
    return { field: el.assistantExternalModel, message: "AI 帮画需要文本输入与文本输出能力。" };
  }
  return null;
}

export function assistantConfigured() {
  return assistantSettingsIssue(storedSettings()) === null;
}

export function updateAssistantStyle(style) {
  const settings = storedSettings();
  const next = { ...settings, style: style === "tags" ? "tags" : "natural" };
  writeStored(ASSISTANT_KEY, next);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: next }));
}

function clearError() {
  el.assistantError.hidden = true;
  el.assistantError.textContent = "";
  el.assistantExternalModel.removeAttribute("aria-invalid");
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
  const resolved = externalModelById(el.assistantExternalModel.value);
  if (resolved === null) {
    el.assistantModelCapabilities.textContent = assistantExternalModels().length === 0
      ? "没有可用的外部模型。请先在模型管理中新增。"
      : "请选择一个支持文本输入与输出的外部模型。";
    el.assistantContext.textContent = "";
    return;
  }
  el.assistantModelCapabilities.textContent = externalModelCapabilities(resolved.model);
  el.assistantContext.textContent = `${resolved.provider.name} · ${externalModelLabel(resolved.model)}`;
}

function renderModelOptions(settings) {
  const models = assistantExternalModels();
  const groups = new Map();
  for (const model of models) {
    const group = groups.get(model.providerId) ?? { name: model.providerName, models: [] };
    group.models.push(model);
    groups.set(model.providerId, group);
  }
  el.assistantExternalModel.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = models.length === 0 ? "没有可用的外部模型" : "请选择外部模型";
  el.assistantExternalModel.append(placeholder);
  for (const group of groups.values()) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group.name;
    for (const model of group.models) {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = externalModelLabel(model);
      optgroup.append(option);
    }
    el.assistantExternalModel.append(optgroup);
  }
  const stored = models.some((model) => model.id === settings.externalModelId);
  el.assistantExternalModel.value = stored ? settings.externalModelId : "";
  updateCapabilities();
}

function fillForm(settings) {
  el.assistantPromptStyle.value = settings.style;
  el.assistantToolMode.value = settings.toolMode;
  renderModelOptions(settings);
  clearError();
}

async function refreshOptions(settings) {
  el.assistantModelCapabilities.textContent = "正在读取外部模型…";
  try {
    await loadExternalOptions();
    renderModelOptions(settings);
  } catch (error) {
    el.assistantModelCapabilities.textContent = `读取外部模型失败：${error.message}`;
    showError(`读取外部模型失败：${error.message}`, null);
  }
}

export function openAssistantSettings(message = "", field = null) {
  previousFocus = document.activeElement;
  const settings = storedSettings();
  fillForm(settings);
  el.assistantOverlay.hidden = false;
  if (message !== "") {
    showError(message, field);
  }
  void refreshOptions(settings);
  el.assistantExternalModel.focus();
}

function hideAssistantSettings() {
  el.assistantOverlay.hidden = true;
  clearError();
  const target = previousFocus !== null && previousFocus.isConnected && previousFocus.disabled !== true
    ? previousFocus
    : null;
  previousFocus = null;
  if (target !== null) {
    target.focus();
  }
}

export function closeAssistantSettings() {
  hideAssistantSettings();
}

function saveAssistantSettings() {
  const settings = formSettings();
  const issue = assistantSettingsIssue(settings);
  if (issue !== null) {
    showError(issue.message, issue.field);
    focusField(issue.field);
    return;
  }
  writeStored(ASSISTANT_KEY, settings);
  const resolved = externalModelById(settings.externalModelId);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: settings }));
  hideAssistantSettings();
  setStatus("助手设置已保存", resolved === null ? "" : externalModelLabel(resolved.model));
}

function clearAssistantSettings() {
  removeStored(ASSISTANT_KEY);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: null }));
  el.assistantPromptStyle.value = "natural";
  el.assistantExternalModel.value = "";
  hideAssistantSettings();
  setStatus("助手设置已清除", "");
}

export function startAssistantSettings() {
  el.assistantClose.addEventListener("click", closeAssistantSettings);
  el.assistantCancel.addEventListener("click", closeAssistantSettings);
  el.assistantOverlay.addEventListener("click", (event) => {
    if (event.target === el.assistantOverlay) {
      closeAssistantSettings();
    }
  });
  el.assistantForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveAssistantSettings();
  });
  el.assistantManageModels.addEventListener("click", () => {
    closeAssistantSettings();
    openModelManager("external");
  });
  el.assistantExternalModel.addEventListener("change", () => {
    clearError();
    updateCapabilities();
  });
  el.assistantPromptStyle.addEventListener("change", () => {
    clearError();
  });
  document.addEventListener("external-options-changed", () => {
    if (!el.assistantOverlay.hidden) {
      renderModelOptions(formSettings());
    }
  });
}
