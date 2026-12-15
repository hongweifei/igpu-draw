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

const WINDOWS_VIDEO_SCRIPT = [
  "$drivers = @();",
  "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {",
  "  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;",
  "  $size = $p.'HardwareInformation.qwMemorySize';",
  "  if ($p.DriverDesc -and $p.MatchingDeviceId -and $size) {",
  "    $drivers += [pscustomobject]@{ Id = [string]$p.MatchingDeviceId; Desc = [string]$p.DriverDesc; Memory = [int64]$size }",
  "  }",
  "};",
  "$result = @();",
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
  "  $result += [pscustomobject]@{ Name = $name; PNPDeviceID = $pnp; AdapterCompatibility = [string]$gpu.AdapterCompatibility; AdapterRAM = $memory }",
  "}",
  "$result | ConvertTo-Json -Compress",
].join("\n");

function windowsDevices() {
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_VIDEO_SCRIPT], {
    encoding: "utf8",
    timeout: 8000,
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

function pciSlotKey(value) {
  const match = /([0-9a-f]{2}:[0-9a-f]{2}\.[0-7])/i.exec(String(value ?? ""));
  return match ? match[1].toLowerCase() : String(value ?? "").trim().toLowerCase();
}

function linuxNvidiaDevices() {
  const result = spawnSync(
    "nvidia-smi",
    ["--query-gpu=name,memory.total,pci.bus_id", "--format=csv,noheader,nounits"],
    { encoding: "utf8", timeout: 4000 },
  );
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return [];
  }
  const devices = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.trim() === "") {
      continue;
    }
    const [name = "", memory = "", pci = ""] = line.split(",").map((value) => value.trim());
    if (name === "") {
      continue;
    }
    const memoryMib = Number(memory);
    const memoryBytes = Number.isFinite(memoryMib) && memoryMib > 0 ? Math.round(memoryMib * 1024 * 1024) : 0;
    devices.push(device("nvidia", name, memoryBytes, pci === "" ? null : pci));
  }
  return devices;
}

function cleanPciName(vendor, raw) {
  let name = String(raw ?? "");
  name = name.replace(/^NVIDIA Corporation\s*/i, "")
    .replace(/^Advanced Micro Devices, Inc\.?\s*(?:\[AMD\/ATI\]\s*)?/i, "")
    .replace(/^AMD\/ATI\s*/i, "")
    .replace(/^Intel Corporation\s*/i, "");
  const model = /\[([^\]]*(?:GeForce|Radeon|Arc|Instinct|FirePro|Vega|Navi)[^\]]*)\]/i.exec(name);
  if (model !== null) {
    name = model[1].trim();
  }
  name = name.replace(/\s*\[[0-9a-f]{4}:[0-9a-f]{4}\]\s*(?:\(rev[^)]*\))?\s*$/i, "").trim();
  return name || vendorLabel(vendor);
}

function linuxPciDevices() {
  const result = spawnSync("lspci", ["-nn"], { encoding: "utf8", timeout: 4000 });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return [];
  }
  const devices = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^([0-9a-f:.]+)\s+(?:VGA compatible controller|3D controller|Display controller)\b[^:]*:\s*(.*)$/i.exec(line.trim());
    if (match === null) {
      continue;
    }
    const slot = match[1];
    const rest = match[2];
    const ids = /\[([0-9a-f]{4}):([0-9a-f]{4})\]\s*(?:\(rev[^)]*\))?\s*$/i.exec(rest);
    const vendor = ids === null
      ? vendorFromText(rest)
      : PCI_VENDORS.get(ids[1].toLowerCase()) ?? null;
    if (vendor === null) {
      continue;
    }
    const name = cleanPciName(vendor, rest);
    devices.push(device(vendor, name, 0, slot));
  }
  return devices;
}

function linuxSysfsDevices(skipNvidia, pciBySlot) {
  const drm = "/sys/class/drm";
  let entries = [];
  try {
    entries = readdirSync(drm).filter((entry) => /^card\d+$/.test(entry));
  } catch {
    entries = [];
  }
  const devices = [];
  for (const entry of entries) {
    const base = path.join(drm, entry, "device");
    let vendor = null;
    try {
      vendor = PCI_VENDORS.get(readFileSync(path.join(base, "vendor"), "utf8").trim().replace(/^0x/i, "").toLowerCase()) ?? null;
    } catch {
      vendor = null;
    }
    if (vendor === null || (skipNvidia && vendor === "nvidia")) {
      continue;
    }
    let memoryBytes = 0;
    try {
      memoryBytes = Number(readFileSync(path.join(base, "mem_info_vram_total"), "utf8").trim());
    } catch {
      memoryBytes = 0;
    }
    let slot = null;
    try {
      const match = /^PCI_SLOT_NAME=(.+)$/m.exec(readFileSync(path.join(base, "uevent"), "utf8"));
      slot = match === null ? null : match[1].trim();
    } catch {
      slot = null;
    }
    const pciEntry = slot === null ? null : pciBySlot.get(pciSlotKey(slot)) ?? null;
    const name = pciEntry?.name ?? `${vendorLabel(vendor)} GPU`;
    devices.push(device(vendor, name, memoryBytes, slot ?? pciEntry?.pnp ?? null));
  }
  return devices;
}

function linuxDevices() {
  const nvidia = linuxNvidiaDevices();
  const pci = linuxPciDevices();
  const pciBySlot = new Map(pci.filter((item) => item.pnp !== null).map((item) => [pciSlotKey(item.pnp), item]));
  const devices = [...nvidia, ...linuxSysfsDevices(nvidia.length > 0, pciBySlot)];
  for (const item of pci) {
    const covered = devices.some((existing) =>
      (item.pnp !== null && existing.pnp !== null && pciSlotKey(item.pnp) === pciSlotKey(existing.pnp))
      || (item.vendor === existing.vendor && item.name === existing.name));
    if (!covered) {
      devices.push(item);
    }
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
