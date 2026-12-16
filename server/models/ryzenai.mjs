// Ryzen AI 官方模型的缓存视图与安装操作。
//
// 官方权重由 GenAI-SD 下载到工作台缓存目录；这里只暴露缓存状态与下载控制，
// 模型选择器、模型管理与作业使用同一份目录。

import { existsSync } from "node:fs";
import {
  cancelModelInstall,
  deleteModelCache,
  modelCacheStatus,
  modelInstallStates,
  startModelInstall,
} from "../backends/ryzenai.mjs";
import { engineSupported, findEngine } from "../engines/registry.mjs";
import { openPath } from "../core/platform.mjs";
import { allPresets, findPreset } from "./catalog.mjs";
import { channelLabel, presetModelId, presetModelLabel } from "./channels.mjs";

function ryzenAiPreset(id) {
  const preset = findPreset(id);
  if (preset.nodeId !== "local" || preset.channel !== "ryzenai") {
    throw new Error(`${preset.label} 不是本机 Ryzen AI 模型`);
  }
  return preset;
}

const PLATFORM_MESSAGE = "Ryzen AI 当前仅支持 Windows；AMD 官方 Linux NPU flow 与现有 GenAI-SD 后端不兼容";

// 安装、删除与打开目录都会改动或调用 Windows-only 的 GenAI-SD，
// 必须在入口统一拒绝非 Windows 平台的直接 API 调用。
function requireRyzenAiPlatform() {
  const engine = findEngine("ryzenai");
  if (engine !== null && !engineSupported(engine)) {
    throw new Error(PLATFORM_MESSAGE);
  }
}

export function ryzenAiModelView() {
  const engine = findEngine("ryzenai");
  const platformSupported = engine === null || engineSupported(engine);
  const items = allPresets()
    .filter((preset) => preset.nodeId === "local" && preset.channel === "ryzenai")
    .map((preset) => ({
      ...modelCacheStatus(preset),
      platformSupported,
      modelId: presetModelId(preset),
      modelLabel: presetModelLabel(preset),
      family: preset.family,
      channel: preset.channel,
      channelLabel: channelLabel(preset.channel),
      note: preset.note,
      steps: preset.steps,
      width: preset.width,
      height: preset.height,
      minSize: preset.minSize ?? null,
      maxSize: preset.maxSize ?? null,
      sizeMultiple: preset.sizeMultiple,
      referenceLimit: preset.config.referenceLimit ?? 0,
      edit: preset.config.edit === true || preset.config.imageToImage === true,
    }));
  return { items, installs: modelInstallStates() };
}

export function installRyzenAiModel(id, repair = false) {
  requireRyzenAiPlatform();
  return startModelInstall(ryzenAiPreset(id), { repair });
}

export function cancelRyzenAiInstall(id) {
  requireRyzenAiPlatform();
  return cancelModelInstall(id);
}

export async function deleteRyzenAiModel(id) {
  requireRyzenAiPlatform();
  return deleteModelCache(ryzenAiPreset(id));
}

export async function openRyzenAiModelDirectory(id) {
  requireRyzenAiPlatform();
  const preset = ryzenAiPreset(id);
  const status = modelCacheStatus(preset);
  if (!existsSync(status.directory)) {
    throw new Error("模型尚未下载，没有可打开的目录");
  }
  const result = await openPath(status.directory);
  if (!result.opened) {
    throw new Error(`无法用 ${result.command} 打开 ${result.path}：${result.error ?? "系统文件管理器不可用"}；请手动打开该路径`);
  }
  return { directory: result.path };
}
