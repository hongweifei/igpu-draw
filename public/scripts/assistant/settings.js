// AI 助手设置：接口地址、模型、密钥、提示词格式、图片输入与工具执行方式。

import { postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { ASSISTANT_KEY, readStored, writeStored } from "../core/store.js";

const STYLE_LABELS = { tags: "标签式", natural: "自然语言" };

let previousFocus = null;
let testBusy = false;

function normalizeBaseUrl(value) {
  return value.trim().replace(/\/+$/, "");
}

function storedSettings() {
  const stored = readStored(ASSISTANT_KEY);
  if (stored === null || typeof stored !== "object") {
    return { baseUrl: "", model: "", apiKey: "", style: "natural", vision: "auto", toolMode: "auto" };
  }
  return {
    baseUrl: typeof stored.baseUrl === "string" ? normalizeBaseUrl(stored.baseUrl) : "",
    model: typeof stored.model === "string" ? stored.model.trim() : "",
    apiKey: typeof stored.apiKey === "string" ? stored.apiKey.trim() : "",
    style: stored.style === "tags" ? "tags" : "natural",
    vision: stored.vision === "on" || stored.vision === "off" ? stored.vision : "auto",
    toolMode: stored.toolMode === "confirm" ? "confirm" : "auto",
  };
}

function formSettings() {
  return {
    baseUrl: normalizeBaseUrl(el.assistantUrl.value),
    model: el.assistantModel.value.trim(),
    apiKey: el.assistantKey.value.trim(),
    style: el.assistantPromptStyle.value === "tags" ? "tags" : "natural",
    vision: el.assistantVision.value === "on" || el.assistantVision.value === "off"
      ? el.assistantVision.value
      : "auto",
    toolMode: el.assistantToolMode.value === "confirm" ? "confirm" : "auto",
  };
}

function endpointSettings() {
  return {
    baseUrl: normalizeBaseUrl(el.assistantUrl.value),
    apiKey: el.assistantKey.value.trim(),
    model: el.assistantModel.value.trim(),
  };
}

function validBaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function assistantSettings() {
  return storedSettings();
}

export function assistantSettingsIssue(settings) {
  return settingsIssue(settings);
}

export function assistantConfigured() {
  const settings = storedSettings();
  return isConfigured(settings);
}

export function updateAssistantStyle(style) {
  const settings = storedSettings();
  const next = { ...settings, style: style === "tags" ? "tags" : "natural" };
  writeStored(ASSISTANT_KEY, next);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: next }));
}

function isConfigured(settings) {
  return validBaseUrl(settings.baseUrl) && settings.model !== "";
}

function settingsIssue(settings) {
  if (settings.baseUrl === "") {
    return { field: el.assistantUrl, message: "请填写助手接口地址。" };
  }
  if (!validBaseUrl(settings.baseUrl)) {
    return { field: el.assistantUrl, message: "接口地址需要是有效的 http 或 https 地址。" };
  }
  if (settings.model === "") {
    return { field: el.assistantModel, message: "请填写模型名称。" };
  }
  return null;
}

function updateContext(settings) {
  const vision = settings.vision === "on" ? "始终发送图片" : settings.vision === "off" ? "只发送文字" : "自动判断图片输入";
  el.assistantContext.textContent =
    `输出格式：${STYLE_LABELS[settings.style]}。${vision}。助手按当前格式准备提示词，并通过工具决定是否立即绘图。`;
}

function clearError() {
  el.assistantError.hidden = true;
  el.assistantError.textContent = "";
  for (const field of [el.assistantUrl, el.assistantModel, el.assistantKey]) {
    field.removeAttribute("aria-invalid");
  }
}

function testStatus(message, kind = "") {
  el.assistantTestStatus.textContent = message;
  el.assistantTestStatus.classList.toggle("error", kind === "error");
  el.assistantTestStatus.classList.toggle("success", kind === "success");
}

function clearTestStatus() {
  testStatus("");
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
  if (typeof field.select === "function") {
    field.select();
  }
}

function resetKeyVisibility() {
  el.assistantKey.type = "password";
  el.assistantKeyToggle.textContent = "显示";
  el.assistantKeyToggle.setAttribute("aria-pressed", "false");
}

function fillForm(settings) {
  el.assistantUrl.value = settings.baseUrl;
  el.assistantModel.value = settings.model;
  el.assistantKey.value = settings.apiKey;
  el.assistantPromptStyle.value = settings.style;
  el.assistantVision.value = settings.vision;
  el.assistantToolMode.value = settings.toolMode;
  resetKeyVisibility();
  clearError();
  clearTestStatus();
}

function firstEmptyField(settings) {
  if (settings.baseUrl === "") {
    return el.assistantUrl;
  }
  if (settings.model === "") {
    return el.assistantModel;
  }
  return el.assistantUrl;
}

export function openAssistantSettings(message = "", field = null) {
  previousFocus = document.activeElement;
  const settings = storedSettings();
  fillForm(settings);
  updateContext(settings);
  el.assistantOverlay.hidden = false;
  if (message !== "") {
    showError(message, field);
  }
  focusField(field ?? firstEmptyField(settings));
}

function hideAssistantSettings() {
  el.assistantOverlay.hidden = true;
  clearError();
  clearTestStatus();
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
  const issue = settingsIssue(settings);
  if (issue !== null) {
    showError(issue.message, issue.field);
    focusField(issue.field);
    return;
  }
  writeStored(ASSISTANT_KEY, settings);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: settings }));
  hideAssistantSettings();
  setStatus("助手设置已保存", `${settings.model} · ${STYLE_LABELS[settings.style]}`);
}

function clearAssistantSettings() {
  localStorage.removeItem(ASSISTANT_KEY);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: null }));
  el.assistantPromptStyle.value = "natural";
  el.assistantModelList.innerHTML = "";
  hideAssistantSettings();
  setStatus("助手设置已清除", "");
}

function toggleKeyVisibility() {
  const visible = el.assistantKey.type === "password";
  el.assistantKey.type = visible ? "text" : "password";
  el.assistantKeyToggle.textContent = visible ? "隐藏" : "显示";
  el.assistantKeyToggle.setAttribute("aria-pressed", String(visible));
}

function populateModels(models) {
  el.assistantModelList.innerHTML = "";
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model;
    el.assistantModelList.append(option);
  }
  if (el.assistantModel.value.trim() === "" && models.length > 0) {
    el.assistantModel.value = models[0];
  }
}

function validateEndpointFields() {
  const settings = endpointSettings();
  if (!validBaseUrl(settings.baseUrl)) {
    showError("请先填写有效的接口地址。", el.assistantUrl);
    focusField(el.assistantUrl);
    return null;
  }
  clearError();
  return settings;
}

async function fetchModels() {
  if (testBusy) {
    return;
  }
  const settings = validateEndpointFields();
  if (settings === null) {
    return;
  }
  testBusy = true;
  el.assistantFetchModels.disabled = true;
  el.assistantTest.disabled = true;
  testStatus("正在读取模型…");
  try {
    const result = await postJson("/api/assistant/models", {
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
    });
    populateModels(result.models ?? []);
    testStatus(`连接成功 · 读取到 ${result.count ?? 0} 个模型`, "success");
  } catch (error) {
    testStatus(error.message, "error");
  } finally {
    testBusy = false;
    el.assistantFetchModels.disabled = false;
    el.assistantTest.disabled = false;
  }
}

async function testConnection() {
  if (testBusy) {
    return;
  }
  const settings = validateEndpointFields();
  if (settings === null) {
    return;
  }
  testBusy = true;
  el.assistantFetchModels.disabled = true;
  el.assistantTest.disabled = true;
  testStatus("正在测试连接…");
  try {
    const result = await postJson("/api/assistant/test", settings);
    populateModels(result.models ?? []);
    if (result.modelFound === false) {
      testStatus(result.warning ?? `模型列表中没有 ${settings.model}`, "error");
    } else {
      testStatus(`连接成功 · ${result.count ?? 0} 个模型`, "success");
    }
  } catch (error) {
    testStatus(error.message, "error");
  } finally {
    testBusy = false;
    el.assistantFetchModels.disabled = false;
    el.assistantTest.disabled = false;
  }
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
  el.assistantKeyToggle.addEventListener("click", toggleKeyVisibility);
  el.assistantClear.addEventListener("click", clearAssistantSettings);
  el.assistantFetchModels.addEventListener("click", () => {
    void fetchModels();
  });
  el.assistantTest.addEventListener("click", () => {
    void testConnection();
  });
  el.assistantPromptStyle.addEventListener("change", () => {
    updateContext(formSettings());
  });
  for (const field of [el.assistantUrl, el.assistantModel, el.assistantKey]) {
    field.addEventListener("input", () => {
      clearError();
      clearTestStatus();
    });
  }
}
