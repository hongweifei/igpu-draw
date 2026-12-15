// 硬件与厂商探测：把 AMD、NVIDIA、Intel 与 Apple 的差异收敛成一份能力描述。
//
// 探测只用于选择默认通道、判断引擎是否适配以及展示加速信息。推理是否真的
// 可用仍由引擎安装、PyTorch 后端与权重就绪状态共同决定。探测失败时返回
// unknown，不阻止任何引擎启动。

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runtimeSettings } from "./runtime-settings.mjs";

const VENDOR_LABELS = {
  amd: "AMD",
  nvidia: "NVIDIA",
  intel: "Intel",
  apple: "Apple",
  unknown: "未知",
};

const VALID_VENDORS = new Set(Object.keys(VENDOR_LABELS));
const PCI_VENDORS = new Map([
  ["1002", "amd"],
  ["10de", "nvidia"],
  ["8086", "intel"],
  ["106b", "apple"],
]);

const CHANNEL_RANKS = {
  amd: { npu: 0, ryzenai: 1, thenoise: 2, comfyui: 3, "sd-cpp": 4, openvino: 6, online: 5 },
  nvidia: { comfyui: 0, thenoise: 1, "sd-cpp": 2, npu: 3, ryzenai: 4, openvino: 6, online: 5 },
  intel: { openvino: 0, comfyui: 1, "sd-cpp": 2, thenoise: 3, npu: 4, ryzenai: 5, online: 6 },
  apple: { comfyui: 0, "sd-cpp": 1, thenoise: 2, npu: 3, ryzenai: 4, openvino: 6, online: 5 },
  unknown: { comfyui: 0, "sd-cpp": 1, thenoise: 2, npu: 3, ryzenai: 4, openvino: 6, online: 5 },
};

let cached = null;
let cachedKey = "";

export function vendorLabel(vendor) {
  return VENDOR_LABELS[vendor] ?? VENDOR_LABELS.unknown;
}

export function hardwareProfile() {
  const overrides = runtimeSettings().hardware;
  const key = `${overrides.cpuVendor}\n${overrides.gpuVendor}\n${overrides.gpuName}`;
  if (cached === null || cachedKey !== key) {
    cached = detectHardware(overrides);
    cachedKey = key;
  }
  return cached;
}

function validVendor(value) {
  const vendor = String(value ?? "").trim().toLowerCase();
  return VALID_VENDORS.has(vendor) && vendor !== "unknown" ? vendor : null;
}

function cpuVendor() {
  const model = String(os.cpus()[0]?.model ?? "");
  if (/amd|ryzen|epyc|threadripper/i.test(model)) {
    return "amd";
  }
  if (/intel|xeon|core\(tm\)|core i[3579]/i.test(model)) {
    return "intel";
  }
  if (/apple/i.test(model) || (process.platform === "darwin" && process.arch === "arm64")) {
    return "apple";
  }
  return "unknown";
}

function vendorFromText(value) {
  const text = String(value ?? "");
  if (/nvidia|geforce|quadro|tesla|rtx/i.test(text)) {
    return "nvidia";
  }
  if (/advanced micro devices|amd|radeon|instinct|firepro/i.test(text)) {
    return "amd";
  }
  if (/intel|arc|iris|uhd graphics/i.test(text)) {
    return "intel";
  }
  if (/apple|m[1-4] (pro|max|ultra)?/i.test(text)) {
    return "apple";
  }
  return null;
}

function vendorFromPnp(value) {
  const match = /VEN_([0-9A-F]{4})/i.exec(String(value ?? ""));
  return match === null ? null : PCI_VENDORS.get(match[1].toLowerCase()) ?? null;
}

function isDiscrete(vendor, name) {
  if (vendor === "nvidia") {
    return true;
  }
  if (vendor === "amd") {
    return /\b(rx|pro|instinct|firepro|radeon vii)\b/i.test(name)
      && !/radeon(?:\(tm\))? graphics/i.test(name);
  }
  if (vendor === "intel") {
    return /\barc\s*(?:a|b)\d/i.test(name) || /\barc pro\b/i.test(name);
  }
  return false;
}

function device(vendor, name, memoryBytes, pnp = null) {
  return {
    vendor,
    name: String(name ?? "").trim() || vendorLabel(vendor),
    memoryBytes: Number.isFinite(memoryBytes) && memoryBytes > 0 ? memoryBytes : 0,
    pnp,
    discrete: isDiscrete(vendor, String(name ?? "")),
  };
}

function windowsDevices() {
  const script = "Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID,AdapterCompatibility,AdapterRAM | ConvertTo-Json -Compress";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    timeout: 6000,
    windowsHide: true,
  });
  if (result.status !== 0 || typeof result.stdout !== "string" || result.stdout.trim() === "") {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((item) => item !== null && typeof item === "object")
    .map((item) => {
      const name = String(item.Name ?? "");
      const pnp = String(item.PNPDeviceID ?? "");
      const vendor = vendorFromPnp(pnp) ?? vendorFromText(`${name} ${item.AdapterCompatibility ?? ""}`) ?? "unknown";
      return device(vendor, name, Number(item.AdapterRAM), pnp);
    })
    .filter((item) => item.vendor !== "unknown" || item.name !== "");
}

function linuxDevices() {
  const devices = [];
  const drm = "/sys/class/drm";
  let entries = [];
  try {
    entries = readdirSync(drm, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^card\d+$/.test(entry.name)) {
      continue;
    }
    const base = path.join(drm, entry.name, "device");
    let vendor = null;
    try {
      vendor = PCI_VENDORS.get(readFileSync(path.join(base, "vendor"), "utf8").trim().replace(/^0x/i, "").toLowerCase()) ?? null;
    } catch {
      vendor = null;
    }
    if (vendor === null) {
      continue;
    }
    let memoryBytes = 0;
    try {
      memoryBytes = Number(readFileSync(path.join(base, "mem_info_vram_total"), "utf8").trim());
    } catch {
      memoryBytes = 0;
    }
    devices.push(device(vendor, entry.name, memoryBytes));
  }
  if (devices.length > 0) {
    return devices;
  }
  const lspci = spawnSync("lspci", ["-nn"], { encoding: "utf8", timeout: 4000 });
  if (lspci.status !== 0 || typeof lspci.stdout !== "string") {
    return [];
  }
  for (const line of lspci.stdout.split(/\r?\n/)) {
    if (!/\b(VGA compatible controller|3D controller|Display controller)\b/i.test(line)) {
      continue;
    }
    const ids = /\[([0-9a-f]{4}):[0-9a-f]{4}\]/i.exec(line);
    const vendor = ids === null ? vendorFromText(line) : PCI_VENDORS.get(ids[1].toLowerCase()) ?? null;
    if (vendor === null) {
      continue;
    }
    const name = line.replace(/^[^:]+:\s*/, "").trim();
    devices.push(device(vendor, name, 0));
  }
  return devices;
}

function macOSDevices() {
  if (process.arch === "arm64") {
    return [device("apple", os.cpus()[0]?.model ?? "Apple Silicon", os.totalmem())];
  }
  const result = spawnSync("system_profiler", ["SPDisplaysDataType"], { encoding: "utf8", timeout: 8000 });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return [];
  }
  const devices = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^\s*Chipset Model:\s*(.+)$/i.exec(line);
    if (match === null) {
      continue;
    }
    const name = match[1].trim();
    const vendor = vendorFromText(name) ?? (process.arch === "arm64" ? "apple" : "unknown");
    devices.push(device(vendor, name, 0));
  }
  return devices;
}

function platformDevices() {
  if (process.platform === "win32") {
    return windowsDevices();
  }
  if (process.platform === "darwin") {
    return macOSDevices();
  }
  return linuxDevices();
}

function choosePrimary(devices) {
  return [...devices].sort((left, right) => {
    if (left.discrete !== right.discrete) {
      return left.discrete ? -1 : 1;
    }
    return right.memoryBytes - left.memoryBytes;
  })[0] ?? null;
}

function supportsFor(vendor, devices, platform, cpu) {
  const vendors = new Set(devices.map((item) => item.vendor));
  if (vendor !== "unknown") {
    vendors.add(vendor);
  }
  return {
    cuda: vendors.has("nvidia") && platform !== "darwin",
    rocm: vendors.has("amd") && platform !== "darwin",
    xpu: vendors.has("intel"),
    metal: platform === "darwin",
    vulkan: platform !== "darwin" && (vendors.has("amd") || vendors.has("nvidia") || vendors.has("intel")),
    npu: cpu === "amd",
    openvino: vendors.has("intel") || cpu === "intel",
  };
}

function detectHardware(overrides) {
  const platform = process.platform;
  const detected = platformDevices().filter((item) => item !== null);
  const cpu = validVendor(overrides.cpuVendor) ?? cpuVendor();
  const override = validVendor(overrides.gpuVendor);
  const primaryDetected = choosePrimary(detected);
  const primary = override === null
    ? primaryDetected
    : device(override, overrides.gpuName || primaryDetected?.name || vendorLabel(override), primaryDetected?.memoryBytes ?? 0);
  const devices = override === null ? detected : [primary];
  const vendor = primary?.vendor ?? "unknown";
  const vendors = [...new Set(devices.map((item) => item.vendor).filter((item) => item !== "unknown"))];
  const unified = primary?.vendor === "apple" || (primary !== null && !primary.discrete);
  const profile = {
    platform,
    vendor,
    vendorLabel: vendorLabel(vendor),
    vendors,
    cpuVendor: cpu,
    cpuVendorLabel: vendorLabel(cpu),
    name: primary?.name ?? "",
    memoryBytes: primary?.memoryBytes ?? 0,
    unified,
    devices,
    source: override === null ? "detected" : "override",
  };
  return {
    ...profile,
    supports: supportsFor(vendor, devices, platform, cpu),
  };
}

function rankFor(vendor) {
  return CHANNEL_RANKS[vendor] ?? CHANNEL_RANKS.unknown;
}

export function channelPriority(channel, hardware = hardwareProfile()) {
  const ranks = rankFor(hardware.vendor);
  return ranks[channel] ?? 99;
}

export function enginePriority(engineId, hardware = hardwareProfile()) {
  const channel = engineId === "vigenflow" ? "npu" : engineId;
  return channelPriority(channel, hardware);
}

export function compareByChannel(left, right, hardware = hardwareProfile()) {
  return channelPriority(left.channel, hardware) - channelPriority(right.channel, hardware);
}

// 引擎声明的厂商范围与当前硬件是否匹配。厂商未知时保持放行，避免探测失败
// 把可用引擎误判成不可用；CPU 厂商用于 NPU 引擎，GPU 厂商用于图形引擎。
export function engineCompatible(engine, hardware = hardwareProfile()) {
  if (engine.id === "openvino" && hardware.cpuVendor === "intel") {
    return true;
  }
  if (Array.isArray(engine.cpuVendors) && hardware.cpuVendor !== "unknown"
    && !engine.cpuVendors.includes(hardware.cpuVendor)) {
    return false;
  }
  if (Array.isArray(engine.vendors)) {
    const vendors = hardware.vendors.length > 0
      ? hardware.vendors
      : [hardware.vendor].filter((item) => item !== "unknown");
    if (vendors.length > 0 && !vendors.some((item) => engine.vendors.includes(item))) {
      return false;
    }
  }
  return true;
}
