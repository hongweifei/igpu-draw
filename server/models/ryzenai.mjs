// Ryzen AI 官方模型的缓存视图与安装操作。
//
// 官方权重由 GenAI-SD 下载到工作台缓存目录；这里只暴露缓存状态与下载控制，
// 模型选择器、模型管理与作业使用同一份目录。

import {
  cancelModelInstall,
  deleteModelCache,
  modelCacheStatus,
  modelInstallStates,
  startModelInstall,
} from "../backends/ryzenai.mjs";
import {
  allPresets,
  channelLabel,
  findPreset,
  presetModelId,
  presetModelLabel,
} from "./catalog.mjs";

function ryzenAiPreset(id) {
  const preset = findPreset(id);
  if (preset.channel !== "ryzenai") {
    throw new Error(`${preset.label} 不是 Ryzen AI 模型`);
  }
  return preset;
}

export function ryzenAiModelView() {
  const items = allPresets()
    .filter((preset) => preset.channel === "ryzenai")
    .map((preset) => ({
      ...modelCacheStatus(preset),
      modelId: presetModelId(preset),
      modelLabel: presetModelLabel(preset),
      family: preset.family,
      channel: preset.channel,
      channelLabel: channelLabel(preset.channel),
      note: preset.note,
      steps: preset.steps,
      width: preset.width,
      height: preset.height,
    }));
  return { items, installs: modelInstallStates() };
}

export function installRyzenAiModel(id) {
  return startModelInstall(ryzenAiPreset(id));
}

export function cancelRyzenAiInstall(id) {
  return cancelModelInstall(id);
}

export async function deleteRyzenAiModel(id) {
  return deleteModelCache(ryzenAiPreset(id));
}
