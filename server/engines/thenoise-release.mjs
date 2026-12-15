// TheNoise 官方发行包解析。
//
// TheNoise 按 GPU 架构发布便携包：Windows 是 -win-x64.zip，Linux 是
// -x64.tar.gz（不带宽标记时才是 Linux）。Windows 读取显卡的 PCI 设备标识或
// 名称，Linux 优先读 KFD 拓扑的 gfx_target_version，再退回 PCI/lspci；
// 也可以在运行设置中填写显卡目标强制指定 gfx 架构或 cuda。
//
// 大于 2 GB 的资产会拆成多个 part；这里把同一组 part 合并成一个安装规格，
// 每个 part 的 SHA-256 与大小由下载管理器分别校验。

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { hardwareProfile } from "../core/hardware.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { IS_WINDOWS, PLATFORM, platformLabel } from "./platform.mjs";
import { latestGithubRelease } from "./releases.mjs";

// PCI 设备标识到 gfx 架构。覆盖 TheNoise 当前发布 ROCm 包的显卡。
const PCI_TARGETS = new Map([
  ["150e", "gfx1150"],
  ["1590", "gfx1150"],
  ["1591", "gfx1150"],
  ["1586", "gfx1151"],
  ["1114", "gfx1152"],
  ["15d0", "gfx1152"],
  ["7590", "gfx1200"],
  ["7550", "gfx1201"],
  ["7551", "gfx1201"],
  ["7580", "gfx1201"],
  ["7581", "gfx1201"],
  ["7591", "gfx1201"],
  ["75a1", "gfx1201"],
  ["75b0", "gfx1201"],
  ["15bf", "gfx1103"],
  ["15c8", "gfx1103"],
  ["164f", "gfx1103"],
  ["73a1", "gfx1030"],
  ["73a2", "gfx1030"],
  ["73a3", "gfx1030"],
  ["73a5", "gfx1030"],
  ["73ab", "gfx1030"],
  ["73ae", "gfx1030"],
  ["73af", "gfx1030"],
  ["73bf", "gfx1030"],
  ["73c3", "gfx1031"],
  ["73ce", "gfx1031"],
  ["73df", "gfx1031"],
  ["73e0", "gfx1032"],
  ["73e1", "gfx1032"],
  ["73e3", "gfx1032"],
  ["73ef", "gfx1032"],
  ["73ff", "gfx1032"],
  ["73e2", "gfx1032"],
  ["73f0", "gfx1032"],
  ["163f", "gfx1033"],
  ["7421", "gfx1034"],
  ["7422", "gfx1034"],
  ["7423", "gfx1034"],
  ["7424", "gfx1034"],
  ["743f", "gfx1034"],
  ["1681", "gfx1035"],
  ["1506", "gfx1036"],
  ["7310", "gfx1010"],
  ["7312", "gfx1010"],
  ["7319", "gfx1010"],
  ["731b", "gfx1010"],
  ["731f", "gfx1010"],
  ["7360", "gfx1011"],
  ["7362", "gfx1011"],
  ["7340", "gfx1012"],
  ["7341", "gfx1012"],
  ["7347", "gfx1012"],
  ["734f", "gfx1012"],
]);

// 营销名称回退：GPU 名称经常只给出 Radeon 型号。
const NAME_TARGETS = [
  [/\b(8060s|8050s|8040s)\b/i, "gfx1151"],
  [/\b(860m|840m|820m)\b/i, "gfx1152"],
  [/\b(890m|880m)\b/i, "gfx1150"],
  [/\b780m\b/i, "gfx1103"],
  [/\b(680m|660m)\b/i, "gfx1035"],
  [/\b610m\b/i, "gfx1036"],
];

function normalizeTarget(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "cuda" || text === "nvidia") {
    return "cuda";
  }
  return /^gfx[0-9]{3}[0-9a-z]?$/.test(text) ? text : null;
}

function windowsAdapters() {
  const script = "Get-CimInstance Win32_VideoController | Select-Object Name,PNPDeviceID | ConvertTo-Json -Compress";
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.status !== 0 || result.stdout.trim() === "") {
    return [];
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

const PCI_VENDORS = new Set(["1002", "10de", "8086"]);

// lspci 的显示控制器名称，按 PCI 标识索引；名称用于识别 gfx 架构。
function lspciNames() {
  const names = new Map();
  const result = spawnSync("lspci", ["-nn"], { encoding: "utf8", timeout: 4000 });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return names;
  }
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!/\b(VGA compatible controller|3D controller|Display controller)\b/i.test(line)) {
      continue;
    }
    const ids = /\[([0-9a-f]{4}):([0-9a-f]{4})\]/i.exec(line);
    if (ids === null) {
      continue;
    }
    const name = line.replace(/^[^:]+:\s*/, "").replace(/\[[0-9a-f]{4}:[0-9a-f]{4}\]\s*$/i, "").trim();
    names.set(`${ids[1].toLowerCase()}:${ids[2].toLowerCase()}`, name);
  }
  return names;
}

// Linux 从 sysfs 读 PCI 标识，与硬件探测一致；没有 sysfs 时退回 lspci。
function linuxAdapters() {
  const names = lspciNames();
  const adapters = new Map();
  const add = (vendor, device, name) => {
    const key = `${vendor}:${device}`;
    if (adapters.has(key) || !PCI_VENDORS.has(vendor)) {
      return;
    }
    adapters.set(key, {
      Name: name ?? names.get(key) ?? `card ${device}`,
      PNPDeviceID: `PCI\\VEN_${vendor.toUpperCase()}&DEV_${device.toUpperCase()}`,
    });
  };
  let cards = [];
  try {
    cards = readdirSync("/sys/class/drm", { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^card\d+$/.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    cards = [];
  }
  for (const card of cards) {
    try {
      const vendor = readFileSync(path.join("/sys/class/drm", card, "device", "vendor"), "utf8")
        .trim().replace(/^0x/i, "").toLowerCase();
      const device = readFileSync(path.join("/sys/class/drm", card, "device", "device"), "utf8")
        .trim().replace(/^0x/i, "").toLowerCase();
      add(vendor, device, null);
    } catch {
      // 虚拟显卡或没有 device 目录；继续看其他卡片。
    }
  }
  if (adapters.size === 0) {
    for (const [key, name] of names) {
      const [vendor, device] = key.split(":");
      add(vendor, device, name);
    }
  }
  return [...adapters.values()];
}

function adapters() {
  return IS_WINDOWS ? windowsAdapters() : linuxAdapters();
}

// Linux 的 KFD 拓扑直接给出 gfx 目标：gfx_target_version =
// major * 10000 + minor * 100 + stepping，例如 110501 → gfx1151。
function gfxNameFromTargetVersion(value) {
  const major = Math.floor(value / 10000);
  const minor = Math.floor((value % 10000) / 100);
  const stepping = value % 100;
  if (major <= 0 || minor > 9 || stepping > 9) {
    return null;
  }
  const name = `gfx${major}${minor}${stepping}`;
  return /^gfx\d{3,4}$/.test(name) ? name : null;
}

function kfdTargets() {
  const root = "/sys/class/kfd/kfd/topology/nodes";
  let nodes = [];
  try {
    nodes = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const targets = [];
  for (const node of nodes) {
    let properties;
    try {
      properties = readFileSync(path.join(root, node, "properties"), "utf8");
    } catch {
      continue;
    }
    const values = new Map();
    for (const line of properties.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length === 2 && /^\d+$/.test(parts[1])) {
        values.set(parts[0], Number(parts[1]));
      }
    }
    if ((values.get("simd_count") ?? 0) === 0) {
      continue;
    }
    const target = gfxNameFromTargetVersion(values.get("gfx_target_version") ?? 0);
    if (target !== null) {
      targets.push(target);
    }
  }
  return [...new Set(targets)];
}

// 当前显卡对应的发行包目标；无法识别时返回 null。
export function detectTarget() {
  const override = normalizeTarget(runtimeSettings().thenoise.target);
  if (override !== null) {
    return override;
  }
  const hardware = hardwareProfile();
  if (hardware.vendor === "nvidia") {
    return "cuda";
  }
  if (hardware.vendor === "intel" || hardware.vendor === "apple") {
    return null;
  }
  if (PLATFORM === "linux") {
    const targets = kfdTargets();
    if (targets.length > 0) {
      return targets[0];
    }
  }
  const primary = hardware.devices.find((item) => item.vendor === hardware.vendor && typeof item.pnp === "string");
  if (primary !== undefined) {
    const match = /DEV_([0-9A-F]{4})/i.exec(primary.pnp);
    if (match !== null && PCI_TARGETS.has(match[1].toLowerCase())) {
      return PCI_TARGETS.get(match[1].toLowerCase());
    }
  }
  const gpus = adapters();
  for (const gpu of gpus) {
    const pnp = String(gpu.PNPDeviceID ?? "");
    const device = /DEV_([0-9A-F]{4})/i.exec(pnp);
    if (device !== null && PCI_TARGETS.has(device[1].toLowerCase())) {
      return PCI_TARGETS.get(device[1].toLowerCase());
    }
  }
  for (const gpu of gpus) {
    const name = String(gpu.Name ?? "");
    const code = /gfx[0-9]{3}[0-9a-z]?/i.exec(name);
    if (code !== null) {
      return code[0].toLowerCase();
    }
  }
  for (const gpu of gpus) {
    const name = String(gpu.Name ?? "");
    for (const [pattern, target] of NAME_TARGETS) {
      if (pattern.test(name)) {
        return target;
      }
    }
  }
  if (gpus.some((gpu) => /nvidia/i.test(String(gpu.Name ?? "")))) {
    return "cuda";
  }
  return null;
}

function digestOf(asset) {
  const value = typeof asset.digest === "string" ? asset.digest : "";
  return value.startsWith("sha256:") ? value.slice("sha256:".length).toLowerCase() : null;
}

function assetGroup(assets, target) {
  // 运行设置中的目标与 detectTarget() 都是小写；发行版资产名保留 upstream
  // 的 gfx120X / gfx110X 大小写，所以统一转小写后再匹配。
  const normalized = target.toLowerCase();
  const family = normalized === "cuda"
    ? "cuda"
    : normalized.replace(/gfx(\d{3})\d$/, "gfx$1x");
  const candidates = [normalized, family];
  for (const candidate of new Set(candidates)) {
    const matching = assets.filter((asset) => {
      const name = String(asset.name ?? "").toLowerCase();
      return IS_WINDOWS
        ? name.endsWith(".zip") && name.includes(`-${candidate}-win-x64`)
        : name.endsWith(".tar.gz") && !name.includes("-win-") && name.includes(`-${candidate}-x64`);
    });
    if (matching.length > 0) {
      return matching;
    }
  }
  return [];
}

function splitParts(assets) {
  const partPattern = /^(.*)\.part(\d+)-of-(\d+)\.(?:zip|tar\.gz)$/i;
  const groups = new Map();
  for (const asset of assets) {
    const name = String(asset.name ?? "");
    const match = partPattern.exec(name);
    if (match === null) {
      return [asset];
    }
    const key = match[1];
    const record = groups.get(key) ?? { total: Number(match[3]), parts: [] };
    record.parts.push({ number: Number(match[2]), asset });
    groups.set(key, record);
  }
  if (groups.size !== 1) {
    return [];
  }
  const group = [...groups.values()][0];
  group.parts.sort((left, right) => left.number - right.number);
  if (group.parts.length !== group.total || group.parts.some((part, index) => part.number !== index + 1)) {
    return [];
  }
  return group.parts.map((part) => part.asset);
}

export async function latestThennoiseRelease() {
  const release = await latestGithubRelease("lemonade-sdk/thenoise");
  return {
    version: String(release.tag_name ?? release.name ?? ""),
    label: String(release.name ?? release.tag_name ?? "TheNoise"),
  };
}

export async function resolveThennoiseInstall() {
  if (!IS_WINDOWS && PLATFORM !== "linux") {
    throw new Error(`TheNoise 没有支持 ${platformLabel()} ${process.arch} 的官方发行包`);
  }
  if (process.arch !== "x64") {
    throw new Error(`TheNoise 没有支持 ${platformLabel()} ${process.arch} 的官方发行包`);
  }
  const target = detectTarget();
  if (target === null) {
    throw new Error("无法识别当前显卡架构；在运行设置中填写 TheNoise 目标为 gfx1152、gfx1151 或 cuda 后重试");
  }
  const release = await latestGithubRelease("lemonade-sdk/thenoise");
  const assets = assetGroup(release.assets, target);
  if (assets.length === 0) {
    throw new Error(`TheNoise ${release.name} 没有适用于 ${target} 的 ${platformLabel()} x86_64 发行包`);
  }
  const parts = splitParts(assets);
  if (parts.length === 0) {
    throw new Error(`TheNoise ${target} 发行包的分片不完整`);
  }
  const sha256 = parts.length === 1 ? digestOf(parts[0]) : null;
  return {
    target,
    label: `TheNoise ${release.name}（${target}）`,
    version: String(release.tag_name ?? release.name ?? ""),
    url: parts[0].browser_download_url,
    archive: IS_WINDOWS ? "zip" : "tar.gz",
    mirrors: ["https://ghfast.top/"],
    bytes: parts.reduce((sum, asset) => sum + (Number(asset.size) || 0), 0),
    sha256,
    parts: parts.map((asset) => ({
      name: String(asset.name),
      url: asset.browser_download_url,
      sha256: digestOf(asset),
      bytes: Number(asset.size) || 0,
    })),
  };
}
