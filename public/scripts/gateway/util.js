// 网关面板共用：状态行、复制反馈与调用统计格式化。

import { copyText } from "../core/clipboard.js";
import { el } from "../core/dom.js";
import { formatCount } from "../core/format.js";

export const BASE_URL = `${window.location.origin}/v1`;

const LABELS = { text: "文本", image: "图片", video: "视频" };

export function setGatewayStatus(text) {
  el.gatewayStatus.textContent = text;
}

export async function copyValue(text, message) {
  try {
    await copyText(text);
    setGatewayStatus(message);
  } catch (error) {
    setGatewayStatus(`复制失败：${error.message}`);
  }
}

export function formatDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  return value < 1000 ? `${Math.round(value)} 毫秒` : `${(value / 1000).toFixed(1)} 秒`;
}

export function usageText(stats) {
  const parts = [];
  if (stats.totalTokens > 0) {
    parts.push(`${formatCount(stats.totalTokens)} tokens`);
  }
  if (stats.mediaCount > 0) {
    parts.push(`${formatCount(stats.mediaCount)} 个媒体`);
  }
  return parts.join(" · ");
}

export function capability(model) {
  const input = model.input.map((item) => LABELS[item] ?? item).join("、");
  const output = model.output.map((item) => LABELS[item] ?? item).join("、");
  return `输入 ${input} · 输出 ${output}`;
}
