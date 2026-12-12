// 资源监控：内存、显存与处理器占用。
//
// 显存来自 Windows 性能计数器，取占用最大的适配器；读数按固定时长缓存，
// 避免每次请求都启动 PowerShell。处理器占用由两次采样之差计算。

import { execFile } from "node:child_process";
import os from "node:os";

const GPU_SCRIPT =
  "$s = Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage','\\GPU Adapter Memory(*)\\Shared Usage' -ErrorAction SilentlyContinue;" +
  " $s.CounterSamples | ForEach-Object { \"$($_.Path)|$($_.CookedValue)\" };" +
  " $gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.AdapterRAM -gt 0 } | Sort-Object AdapterRAM -Descending | Select-Object -First 1;" +
  " if ($null -ne $gpu) { \"adapter|$($gpu.Name)|$($gpu.AdapterRAM)\" }";
const GPU_CACHE_TTL_MS = 3000;

let cpuPrevious = null;
let gpuCache = { at: 0, value: null };

export function readCpu() {
  const snapshot = os.cpus().map((core) => {
    const total = Object.values(core.times).reduce((sum, value) => sum + value, 0);
    return { idle: core.times.idle, total };
  });
  if (cpuPrevious === null) {
    cpuPrevious = snapshot;
    return null;
  }
  let idle = 0;
  let total = 0;
  for (let index = 0; index < snapshot.length; index += 1) {
    idle += snapshot[index].idle - cpuPrevious[index].idle;
    total += snapshot[index].total - cpuPrevious[index].total;
  }
  cpuPrevious = snapshot;
  if (total <= 0) {
    return null;
  }
  return Math.round((1 - idle / total) * 1000) / 10;
}

function readMemory() {
  const total = os.totalmem();
  const free = os.freemem();
  return { total, free, used: total - free };
}

// Windows 的 GPU Adapter Memory 计数器按 LUID 列出所有适配器；选择当前占用
// 最大的一个，核显与独显都适用。适配器名称与 AdapterRAM 来自 Win32_VideoController。
function parseCounters(stdout, memoryTotal) {
  const usage = new Map();
  let adapterName = null;
  let adapterLimit = null;
  for (const line of stdout.trim().split(/\r?\n/)) {
    const [key, value, extra] = line.split("|");
    if (key === "adapter") {
      adapterName = value ?? null;
      adapterLimit = Number(extra);
      if (!Number.isFinite(adapterLimit) || adapterLimit <= 0) {
        adapterLimit = null;
      }
      continue;
    }
    const match = /gpu adapter memory\((.*?)\\(dedicated|shared) usage/i.exec(key);
    if (match === null) {
      continue;
    }
    const amount = Number(value);
    if (!Number.isFinite(amount)) {
      continue;
    }
    const entry = usage.get(match[1]) ?? { dedicated: 0, shared: 0 };
    if (match[2].toLowerCase() === "dedicated") {
      entry.dedicated = amount;
    } else {
      entry.shared = amount;
    }
    usage.set(match[1], entry);
  }
  let selected = null;
  let largest = -1;
  for (const [instance, entry] of usage) {
    const total = entry.dedicated + entry.shared;
    if (total > largest) {
      largest = total;
      selected = entry;
    }
  }
  if (selected === null) {
    return null;
  }
  const dedicatedLimit = adapterLimit;
  const discrete = /\b(RX|RTX|GTX|Arc [AB]|Instinct|Radeon Pro|Pro W)\b/i.test(adapterName ?? "");
  const unified = dedicatedLimit !== null && dedicatedLimit < memoryTotal * 0.5 && !discrete;
  return {
    adapter: adapterName,
    dedicated: selected.dedicated,
    shared: selected.shared,
    total: selected.dedicated + selected.shared,
    dedicatedLimit,
    unified,
  };
}

function readGpu(memory) {
  if (process.platform !== "win32") {
    return Promise.resolve(null);
  }
  if (Date.now() - gpuCache.at < GPU_CACHE_TTL_MS) {
    return Promise.resolve(gpuCache.value);
  }
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", GPU_SCRIPT],
      { timeout: 8000 },
      (error, stdout) => {
        gpuCache = { at: Date.now(), value: error ? null : parseCounters(stdout, memory.total) };
        resolve(gpuCache.value);
      },
    );
  });
}

export async function collectMetrics() {
  const memory = readMemory();
  return {
    memory,
    cpu: readCpu(),
    gpu: await readGpu(memory),
    process: { rss: process.memoryUsage().rss },
  };
}