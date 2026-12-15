// 资源监控：统一内存、GPU 专用/共享显存与处理器占用。

import { getJson } from "./api.js";
import { el, setBar } from "./dom.js";

const INTERVAL_MS = 3000;

let timer = null;

function gib(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function hideGpu() {
  el.vramDedicatedFill.style.width = "0%";
  el.vramSharedFill.style.width = "0%";
  el.vramText.textContent = "不可用";
  el.vramSplit.hidden = true;
  el.gpuMetric.title = "GPU 内存不可用";
}

function showGpu(gpu, memory) {
  const total = gpu.total ?? gpu.dedicated + gpu.shared;
  const denominator = gpu.unified
    ? memory.total
    : (gpu.dedicatedLimit ?? Math.max(total, 1));
  const dedicatedRatio = denominator > 0 ? gpu.dedicated / denominator : 0;
  const sharedRatio = denominator > 0 ? gpu.shared / denominator : 0;
  const dedicatedWidth = Math.min(100, Math.max(0, dedicatedRatio * 100));
  const sharedWidth = Math.min(100 - dedicatedWidth, Math.max(0, sharedRatio * 100));
  el.vramDedicatedFill.style.width = `${dedicatedWidth.toFixed(1)}%`;
  el.vramSharedFill.style.width = `${sharedWidth.toFixed(1)}%`;
  el.vramText.textContent = gib(total);
  el.vramSplit.hidden = false;
  el.vramSplit.textContent = `专用 ${gib(gpu.dedicated)} · 共享 ${gib(gpu.shared)}`;

  const detail = [
    gpu.adapter ?? "GPU",
    `专用显存 ${gib(gpu.dedicated)}${gpu.dedicatedLimit === null ? "" : ` / ${gib(gpu.dedicatedLimit)}`}`,
    `共享显存 ${gib(gpu.shared)}${gpu.unified ? "（来自统一内存）" : ""}`,
    gpu.unified
      ? `统一内存 ${gib(memory.used)} / ${gib(memory.total)}`
      : `系统内存 ${gib(memory.used)} / ${gib(memory.total)}`,
    "蓝色：专用显存 · 橙色：共享显存",
  ];
  el.gpuMetric.title = detail.join("\n");
}

async function refresh() {
  try {
    const data = await getJson("/metrics");
    const { total, free, used: reportedUsed } = data.memory;
    const used = reportedUsed ?? total - free;
    setBar(el.memFill, total > 0 ? used / total : 0);
    el.memText.textContent = `${gib(used)} / ${gib(total)}`;

    if (data.gpu === null || data.gpu === undefined) {
      hideGpu();
    } else {
      showGpu(data.gpu, data.memory);
    }

    el.cpuText.textContent = data.cpu === null ? "--" : `${data.cpu.toFixed(0)}%`;
  } catch {
    el.cpuText.textContent = "--";
  }
}

document.addEventListener("node-changed", () => {
  void refresh();
});

export function startMetrics() {
  refresh();
  if (timer === null) {
    timer = setInterval(refresh, INTERVAL_MS);
  }
}

export function stopMetrics() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}
