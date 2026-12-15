// 资源监控：内存、显存与处理器占用。
//
// Windows 使用性能计数器与 Win32_VideoController；Linux 优先读取 nvidia-smi，
// 没有 NVIDIA 工具时回退 sysfs 的 VRAM 计数。读数按固定时长缓存，避免每次
// 请求都启动外部命令。处理器占用由两次采样之差计算。

import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { hardwareProfile, vendorLabel } from "./hardware.mjs";

const GPU_SCRIPT = [
  "$drivers = @();",
  "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {",
  "  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;",
  "  $size = $p.'HardwareInformation.qwMemorySize';",
  "  if ($p.DriverDesc -and $p.MatchingDeviceId -and $size) {",
  "    $drivers += [pscustomobject]@{ Id = [string]$p.MatchingDeviceId; Desc = [string]$p.DriverDesc; Memory = [int64]$size }",
  "  }",
  "};",
  "$s = Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage','\\GPU Adapter Memory(*)\\Shared Usage' -ErrorAction SilentlyContinue;",
  "$s.CounterSamples | ForEach-Object { \"$($_.Path)|$($_.CookedValue)\" };",
  "$gpus = @();",
  "foreach ($gpu in (Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue)) {",
  "  $memory = [int64]$gpu.AdapterRAM;",
  "  $pnp = [string]$gpu.PNPDeviceID;",
  "  $name = [string]$gpu.Name;",
  "  foreach ($driver in $drivers) {",
  "    if ($driver.Id -ne '' -and $pnp.StartsWith($driver.Id, [System.StringComparison]::OrdinalIgnoreCase)) { $memory = $driver.Memory; break }",
  "  }",
  "  if ($memory -le 4294967295) {",
  "    foreach ($driver in $drivers) {",
  "      if ($driver.Desc -eq $name -and $driver.Memory -gt $memory) { $memory = $driver.Memory; break }",
  "    }",
  "  }",
  "  $gpus += [pscustomobject]@{ Name = $name; Memory = $memory }",
  "}",
  "$selected = $gpus | Where-Object { $_.Memory -gt 0 } | Sort-Object Memory -Descending | Select-Object -First 1;",
  "if ($null -ne $selected) { \"adapter|$($selected.Name)|$($selected.Memory)\" }",
].join("\n");
const GPU_CACHE_TTL_MS = 3000;
const MIB = 1024 * 1024;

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
  for (const entry of usage.values()) {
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

function parseNvidiaMetrics(stdout) {
  let selected = null;
  for (const line of stdout.trim().split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    const [name = "", used = "", total = ""] = line.split(",").map((value) => value.trim());
    const usedMib = Number(used);
    const totalMib = Number(total);
    if (name === "" || !Number.isFinite(usedMib) || !Number.isFinite(totalMib) || totalMib <= 0) {
      continue;
    }
    if (selected === null || totalMib > selected.limitMib) {
      selected = {
        adapter: name,
        dedicated: Math.max(0, Math.round(usedMib * MIB)),
        limit: Math.round(totalMib * MIB),
        limitMib: totalMib,
      };
    }
  }
  if (selected === null) {
    return null;
  }
  return {
    adapter: selected.adapter,
    dedicated: selected.dedicated,
    shared: 0,
    total: selected.dedicated,
    dedicatedLimit: selected.limit,
    unified: false,
  };
}

function linuxSysfsGpu() {
  let entries = [];
  try {
    entries = readdirSync("/sys/class/drm").filter((entry) => /^card\d+$/.test(entry));
  } catch {
    return null;
  }
  let selected = null;
  for (const entry of entries) {
    const base = path.join("/sys/class/drm", entry, "device");
    let used = NaN;
    let total = NaN;
    try {
      used = Number(readFileSync(path.join(base, "mem_info_vram_used"), "utf8").trim());
      total = Number(readFileSync(path.join(base, "mem_info_vram_total"), "utf8").trim());
    } catch {
      continue;
    }
    if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) {
      continue;
    }
    if (selected !== null && total <= selected.limit) {
      continue;
    }
    let vendor = "unknown";
    try {
      const text = readFileSync(path.join(base, "vendor"), "utf8").trim().toLowerCase();
      vendor = text === "0x10de" ? "nvidia" : text === "0x1002" ? "amd" : text === "0x8086" ? "intel" : "unknown";
    } catch {
      vendor = "unknown";
    }
    selected = {
      vendor,
      dedicated: Math.max(0, Math.round(used)),
      limit: Math.round(total),
    };
  }
  if (selected === null) {
    return null;
  }
  const profile = hardwareProfile();
  const adapter = profile.vendor === selected.vendor && profile.name !== ""
    ? profile.name
    : `${vendorLabel(selected.vendor)} GPU`;
  return {
    adapter,
    dedicated: selected.dedicated,
    shared: 0,
    total: selected.dedicated,
    dedicatedLimit: selected.limit,
    unified: false,
  };
}

function readLinuxGpu() {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 4000 },
      (error, stdout) => {
        if (!error) {
          const parsed = parseNvidiaMetrics(stdout);
          if (parsed !== null) {
            resolve(parsed);
            return;
          }
        }
        resolve(linuxSysfsGpu());
      },
    );
  });
}

function readGpu(memory) {
  if (process.platform !== "win32" && process.platform !== "linux") {
    return Promise.resolve(null);
  }
  if (Date.now() - gpuCache.at < GPU_CACHE_TTL_MS) {
    return Promise.resolve(gpuCache.value);
  }
  if (process.platform === "linux") {
    return readLinuxGpu().then((value) => {
      gpuCache = { at: Date.now(), value };
      return value;
    });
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