// 提示词助手：把中文描述与参考图转换为英文提示词。
//
// 接口地址、模型、密钥与提示词格式通过对话框编辑并保存在浏览器本地。
// 转换时缺少配置会打开对话框，保存后继续本次转换。接口地址与模型必填，
// API Key 可留空以支持本地 OpenAI 兼容服务。

import { postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { referenceBase64List } from "../generation/references.js";
import { ASSISTANT_KEY, readStored, state, writeStored } from "../core/store.js";
import { showToast } from "../core/toast.js";

const STYLE_LABELS = { tags: "标签式", natural: "自然语言" };

let pendingEnhance = false;
let previousFocus = null;
let testBusy = false;

function normalizeBaseUrl(value) {
  return value.trim().replace(/\/+$/, "");
}

function storedSettings() {
  const stored = readStored(ASSISTANT_KEY);
  if (stored === null || typeof stored !== "object") {
    return { baseUrl: "", model: "", apiKey: "", style: "natural" };
  }
  return {
    baseUrl: typeof stored.baseUrl === "string" ? normalizeBaseUrl(stored.baseUrl) : "",
    model: typeof stored.model === "string" ? stored.model.trim() : "",
    apiKey: typeof stored.apiKey === "string" ? stored.apiKey.trim() : "",
    style: stored.style === "tags" ? "tags" : "natural",
  };
}

function formSettings() {
  return {
    baseUrl: normalizeBaseUrl(el.assistantUrl.value),
    model: el.assistantModel.value.trim(),
    apiKey: el.assistantKey.value.trim(),
    style: el.assistantPromptStyle.value === "tags" ? "tags" : "natural",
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

function updateStyleChip(settings) {
  const style = settings.style === "tags" ? "tags" : "natural";
  el.assistantStyle.hidden = false;
  el.assistantStyle.textContent = `助手 · ${STYLE_LABELS[style]}`;
  el.assistantStyle.dataset.style = style;
  el.assistantStyle.title = `提示词助手输出格式：${STYLE_LABELS[style]}`;
}

function updateButton() {
  const settings = storedSettings();
  const configured = isConfigured(settings);
  el.assistantToggle.dataset.configured = String(configured);
  updateStyleChip(settings);
  el.assistantToggle.title = configured
    ? `提示词助手：${settings.model} · ${STYLE_LABELS[settings.style]}`
    : "配置提示词助手";
}

function updateContext(settings) {
  el.assistantContext.textContent =
    `输出格式：${STYLE_LABELS[settings.style]}。助手根据描述与参考图直接生成英文提示词。`;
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

export function restoreAssistant() {
  fillForm(storedSettings());
  updateButton();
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
  pendingEnhance = false;
  const target = previousFocus !== null && previousFocus.disabled !== true
    ? previousFocus
    : el.assistantToggle;
  previousFocus = null;
  target.focus();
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
  updateButton();
  const resume = pendingEnhance;
  hideAssistantSettings();
  if (resume) {
    void runEnhance();
    return;
  }
  setStatus("助手设置已保存", `${settings.model} · ${STYLE_LABELS[settings.style]}`);
}

function clearAssistantSettings() {
  localStorage.removeItem(ASSISTANT_KEY);
  el.assistantPromptStyle.value = "natural";
  el.assistantModelList.innerHTML = "";
  updateButton();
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

// 转换提示词；缺少配置时打开对话框，并在保存后继续。
export async function enhancePrompt() {
  const description = el.natureText.value.trim();
  const images = state.mode === "generations" ? [] : await referenceBase64List();
  if (description === "" && images.length === 0) {
    throw new Error("请填写描述或添加参考图");
  }

  const settings = storedSettings();
  const issue = settingsIssue(settings);
  if (issue !== null) {
    pendingEnhance = true;
    openAssistantSettings(issue.message, issue.field);
    return null;
  }

  const payload = { description, ...settings };
  if (images.length > 0) {
    payload.images = images;
  }
  const loras = state.loras
    .filter((item) => typeof item.trigger === "string" && item.trigger !== "")
    .map((item) => ({ label: item.label, trigger: item.trigger }));
  if (loras.length > 0) {
    payload.loras = loras;
  }
  setStatus("正在生成提示词", `${STYLE_LABELS[settings.style]}提示词`);
  const result = await postJson("/api/enhance", payload);
  el.prompt.value = result.prompt;
  if (result.negativePrompt !== "" && result.negativePrompt !== undefined) {
    el.negativePrompt.value = result.negativePrompt;
  }
  setStatus("提示词已生成", "已写入提示词栏，可以继续修改");
  showToast("提示词生成完成", {
    detail: `${STYLE_LABELS[settings.style]}提示词已写入`,
    kind: "success",
  });
  return result;
}

// 转换按钮的完整流程：按钮状态、错误提示与对话框续执行都在这里收口。
export async function runEnhance() {
  if (el.enhanceBtn.disabled) {
    return;
  }
  el.enhanceBtn.disabled = true;
  el.enhanceBtn.textContent = "转换中";
  try {
    await enhancePrompt();
  } catch (error) {
    setStatus("转换失败", error.message);
    showToast("提示词生成失败", {
      detail: error.message,
      kind: "error",
      timeout: 6000,
    });
  } finally {
    el.enhanceBtn.disabled = false;
    el.enhanceBtn.textContent = "转换为提示词";
  }
}

export function startAssistant() {
  el.assistantToggle.addEventListener("click", () => {
    openAssistantSettings();
  });
  el.enhanceBtn.addEventListener("click", () => {
    void runEnhance();
  });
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
  updateButton();
}
