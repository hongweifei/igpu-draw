// TheNoise 官方 Windows 发行包解析。
//
// TheNoise 按 GPU 架构发布不同的 Windows 便携包。安装时读取当前显卡的 PCI
// 设备标识或名称，从 GitHub Releases 选择对应资产；也可以用 THENOISE_TARGET
// 强制指定 gfx 架构或 cuda。
//
// 大于 2 GB 的资产会拆成多个 part；这里把同一组 part 合并成一个安装规格，
// 每个 part 的 SHA-256 与大小由下载管理器分别校验。

import { spawnSync } from "node:child_process";

const RELEASE_API = "https://api.github.com/repos/lemonade-sdk/thenoise/releases/latest";
const RELEASE_CACHE_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20000;

// PCI 设备标识到 gfx 架构。覆盖 TheNoise 当前发布 Windows ROCm 包的显卡。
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

let releaseCache = null;
let releaseCacheAt = 0;

function normalizeTarget(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (text === "cuda" || text === "nvidia") {
    return "cuda";
  }
  return /^gfx[0-9]{3}[0-9a-z]?$/.test(text) ? text : null;
}

function adapters() {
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

// 当前显卡对应的发行包目标；无法识别时返回 null。
export function detectTarget() {
  const override = normalizeTarget(process.env.THENOISE_TARGET);
  if (override !== null) {
    return override;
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

function fetchReleaseViaPowerShell() {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    `$release = Invoke-RestMethod -Uri '${RELEASE_API}' -Headers @{'User-Agent'='igpu-draw/1.0'} -TimeoutSec 20`,
    "$release | ConvertTo-Json -Depth 12 -Compress",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0 || result.stdout.trim() === "") {
    throw new Error(`读取 TheNoise 发行版失败：${result.stderr.trim() || "PowerShell 没有返回内容"}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`读取 TheNoise 发行版失败：${error.message}`);
  }
}

async function fetchRelease() {
  if (releaseCache !== null && Date.now() - releaseCacheAt < RELEASE_CACHE_MS) {
    return releaseCache;
  }
  let release;
  try {
    const response = await fetch(RELEASE_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "igpu-draw/1.0",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`GitHub 返回 ${response.status}`);
    }
    release = await response.json();
  } catch (error) {
    // 部分 Windows 环境的 Node 证书链不包含 GitHub 根证书；PowerShell 使用系统证书库。
    release = fetchReleaseViaPowerShell();
  }
  if (!Array.isArray(release.assets)) {
    throw new Error("TheNoise 发行版没有资产列表");
  }
  releaseCache = release;
  releaseCacheAt = Date.now();
  return release;
}

function digestOf(asset) {
  const value = typeof asset.digest === "string" ? asset.digest : "";
  return value.startsWith("sha256:") ? value.slice("sha256:".length).toLowerCase() : null;
}

function assetGroup(assets, target) {
  const family = target === "cuda"
    ? "cuda"
    : target.replace(/gfx(\d{3})\d$/, "gfx$1X");
  const candidates = [target, family];
  for (const candidate of [...new Set(candidates)]) {
    const matching = assets.filter((asset) => {
      const name = String(asset.name ?? "");
      return name.endsWith(".zip") && name.includes(`-${candidate}-win-x64`);
    });
    if (matching.length > 0) {
      return matching;
    }
  }
  return [];
}

function splitParts(assets) {
  const partPattern = /^(.*)\.part(\d+)-of-(\d+)\.zip$/i;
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
  const release = await fetchRelease();
  return {
    version: String(release.tag_name ?? release.name ?? ""),
    label: String(release.name ?? release.tag_name ?? "TheNoise"),
  };
}

export async function resolveThennoiseInstall() {
  const target = detectTarget();
  if (target === null) {
    throw new Error("无法识别当前显卡架构；设置 THENOISE_TARGET 为 gfx1152、gfx1151 或 cuda 后重试");
  }
  const release = await fetchRelease();
  const assets = assetGroup(release.assets, target);
  if (assets.length === 0) {
    throw new Error(`TheNoise ${release.name} 没有适用于 ${target} 的 Windows 发行包`);
  }
  const parts = splitParts(assets);
  if (parts.length === 0) {
    throw new Error(`TheNoise ${target} 发行包的分片不完整`);
  }
  const sha256 = parts.length === 1 ? digestOf(parts[0]) : null;
  return {
    label: `TheNoise ${release.name}（${target}）`,
    version: String(release.tag_name ?? release.name ?? ""),
    url: parts[0].browser_download_url,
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
