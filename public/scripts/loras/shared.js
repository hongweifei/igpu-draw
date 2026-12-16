// LoRA 面板共享的可变请求集合与纯查询辅助。
import { clampLoraWeight, loraWeightKey } from "../core/lora-weight.js";
import { currentPreset, state } from "../core/store.js";

export const requestedLoras = new Set();

export function requestKey(item) {
  return `${state.loraChannel}:${currentPreset()?.modelId ?? ""}:${item.file ?? item.id}`;
}
const STATUS_LABELS = {
  ok: { text: "可用", kind: "ready" },
  ready: { text: "可用", kind: "ready" },
  available: { text: "可用", kind: "ready" },
  download: { text: "点击下载", kind: "download" },
  downloading: { text: "下载中", kind: "download" },
  error: { text: "不可用", kind: "broken" },
  failed: { text: "不可用", kind: "broken" },
  missing: { text: "点击下载", kind: "download" },
};

export function statusView(status) {
  return STATUS_LABELS[status] ?? { text: status ?? "未知", kind: "" };
}

export function usable(item) {
  return item.status === undefined
    || item.status === ""
    || ["ok", "ready", "available"].includes(item.status);
}

export function isSelected(id) {
  return state.loras.some((item) => item.id === id);
}

export function loraLimit() {
  const preset = currentPreset();
  if (preset !== null) {
    return preset.loraLimit;
  }
  const channel = state.catalog.channels.find((item) => item.id === state.loraChannel);
  return channel?.loras ?? 8;
}

export function selectedWeight(channel, item) {
  if (channel === "npu") {
    return 1;
  }
  return clampLoraWeight(state.loraWeights[loraWeightKey(channel, item.id)] ?? item.weight ?? 1);
}

export function describeRemoved(labels) {
  return labels.length <= 2
    ? labels.join("、")
    : `${labels.slice(0, 2).join("、")} 等 ${labels.length} 个`;
}

// 同一文件在不同本地通道里的标识不同：TheNoise 去掉扩展名，
// stable-diffusion.cpp 与 ComfyUI 使用完整相对路径。
export function loraFileKey(value) {
  return typeof value === "string"
    ? value.replace(/\\/g, "/").replace(/\.safetensors$/i, "").toLowerCase()
    : "";
}

export function needsDownload(item) {
  return item.status === "download" || item.status === "missing";
}
export function fileKey(value) {
  return String(value ?? "").replace(/\\/g, "/").split("/").pop();
}

