// AI 助手设置的读取、校验与写入：助手模型、图像模型、提示词格式与工具权限。

import { el } from "../core/dom.js";
import { ASSISTANT_KEY, availablePresets, currentPreset, readStored, writeStored } from "../core/store.js";
import { onlineModelById } from "../models/online-options.js";

const STYLE_VALUES = ["auto", "tags", "natural"];

export function assistantImagePresets() {
  return availablePresets().filter((preset) => preset.channel !== "online" || preset.online?.output === "image");
}

export function storedSettings() {
  const stored = readStored(ASSISTANT_KEY);
  const presets = assistantImagePresets();
  const current = currentPreset();
  const storedPreset = typeof stored?.imagePresetId === "string" ? stored.imagePresetId.trim() : "";
  const imagePresetId = presets.some((preset) => preset.id === storedPreset)
    ? storedPreset
    : presets.some((preset) => preset.id === current?.id) ? current.id : "";
  if (stored === null || typeof stored !== "object") {
    return { onlineModelId: "", imagePresetId, style: "auto", toolMode: "auto", web: true, read: true };
  }
  // 旧设置没有图像模型字段，视为尚未选择格式，首次读取时回到自动格式。
  const legacy = typeof stored.imagePresetId !== "string";
  return {
    onlineModelId: typeof stored.onlineModelId === "string" ? stored.onlineModelId.trim() : "",
    imagePresetId,
    style: !legacy && STYLE_VALUES.includes(stored.style) ? stored.style : "auto",
    toolMode: stored.toolMode === "confirm" ? "confirm" : "auto",
    web: stored.web !== false,
    read: stored.read !== false,
  };
}

export function assistantSettings() {
  return storedSettings();
}

export function assistantSettingsIssue(settings) {
  if (settings.onlineModelId === "") {
    return { field: el.assistantOnlineModel, message: "请选择在线模型。" };
  }
  const resolved = onlineModelById(settings.onlineModelId);
  if (resolved === null) {
    return { field: el.assistantOnlineModel, message: "选择的在线模型不存在，请重新选择。" };
  }
  if (!resolved.model.input.includes("text") || !resolved.model.output.includes("text")) {
    return { field: el.assistantOnlineModel, message: "AI 帮画需要文本输入与文本输出能力。" };
  }
  if (settings.imagePresetId === "") {
    return { field: el.assistantImageModel, message: "请选择图像模型。" };
  }
  const preset = assistantImagePresets().find((item) => item.id === settings.imagePresetId);
  if (preset === undefined) {
    return { field: el.assistantImageModel, message: "选择的图像模型当前不可用，请重新选择。" };
  }
  return null;
}

export function assistantConfigured() {
  return assistantSettingsIssue(storedSettings()) === null;
}

export function updateAssistantStyle(style) {
  const settings = storedSettings();
  const next = { ...settings, style: STYLE_VALUES.includes(style) ? style : "auto" };
  writeStored(ASSISTANT_KEY, next);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: next }));
}

export function updateAssistantImageModel(presetId) {
  if (!assistantImagePresets().some((preset) => preset.id === presetId)) {
    return;
  }
  const current = storedSettings();
  if (current.imagePresetId === presetId) {
    return;
  }
  const next = { ...current, imagePresetId: presetId };
  writeStored(ASSISTANT_KEY, next);
  document.dispatchEvent(new CustomEvent("assistant-settings-changed", { detail: next }));
}
