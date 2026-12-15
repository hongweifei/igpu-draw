// GitHub 发行版解析：查询最新版本，并按平台与 CPU 架构选出安装资产。
//
// Node 的证书链在部分 Windows 环境无法访问 GitHub API，失败时使用 PowerShell
// 的系统证书库重试。查询结果在进程内缓存，版本检查与安装共用。

import { spawnSync } from "node:child_process";
import {
  IS_WINDOWS,
  PLATFORM,
  platformLabel,
} from "./platform.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();

function digest(asset) {
  const value = typeof asset.digest === "string" ? asset.digest : "";
  return value.startsWith("sha256:") ? value.slice("sha256:".length).toLowerCase() : null;
}

function releaseViaPowerShell(repo) {
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    `$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/${repo}/releases/latest' -Headers @{'User-Agent'='igpu-draw/1.0'} -TimeoutSec 20`,
    "$release | ConvertTo-Json -Depth 12 -Compress",
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0 || result.stdout.trim() === "") {
    throw new Error(result.stderr.trim() || "PowerShell 没有返回发行版信息");
  }
  return JSON.parse(result.stdout);
}

export async function latestGithubRelease(repo) {
  const cached = cache.get(repo);
  if (cached !== undefined && Date.now() - cached.at < CACHE_MS) {
    return cached.release;
  }
  let release;
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "igpu-draw/1.0",
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      throw new Error(`GitHub 返回 ${response.status}`);
    }
    release = await response.json();
  } catch (error) {
    if (!IS_WINDOWS) {
      throw error;
    }
    release = releaseViaPowerShell(repo);
  }
  if (!Array.isArray(release.assets)) {
    throw new Error("发行版没有资产列表");
  }
  cache.set(repo, { at: Date.now(), release });
  return release;
}

function unsupported(name) {
  return new Error(`${name} 没有支持 ${platformLabel()} ${process.arch} 的官方发行包`);
}

// VigenFlow 只发布 Windows 与 Ubuntu amd64 两个包。
export async function resolveVigenflowInstall() {
  if (!["win32", "linux"].includes(PLATFORM) || process.arch !== "x64") {
    throw unsupported("VigenFlow");
  }
  const release = await latestGithubRelease("jia1217/vigenflow");
  const version = String(release.tag_name ?? release.name ?? "");
  const pattern = IS_WINDOWS
    ? /^vgf_.+_windows_amd64\.zip$/i
    : /^vgf_.+_ubuntu_amd64\.zip$/i;
  const asset = release.assets.find((item) => pattern.test(String(item.name ?? "")));
  if (asset === undefined) {
    throw new Error(`VigenFlow ${version} 没有 ${platformLabel()} x86_64 发行包`);
  }
  return {
    label: `VigenFlow ${version}`,
    version,
    url: asset.browser_download_url,
    sha256: digest(asset),
    bytes: Number(asset.size) || 0,
    archive: "zip",
    mirrors: ["https://ghfast.top/"],
    executables: IS_WINDOWS
      ? []
      : [
        "server_running/vgf-serve",
        "server_running/exe_models/*/run.exe",
        "prepare/prepare_base.exe",
      ],
  };
}

const SD_CPP_ASSETS = {
  win32: {
    vulkan: /^sd-.*-bin-win-vulkan-x64\.zip$/i,
  },
  linux: {
    vulkan: /^sd-.*-bin-Linux-.*-x86_64-vulkan\.zip$/i,
    rocm: /^sd-.*-bin-Linux-.*-x86_64-rocm-[\d.]+\.zip$/i,
    cpu: /^sd-.*-bin-Linux-.*-x86_64\.zip$/i,
  },
};

const SD_CPP_FLAVOR_LABELS = {
  vulkan: "Vulkan",
  rocm: "ROCm",
  cpu: "CPU",
};

// stable-diffusion.cpp 在 Linux 上发布 Vulkan、ROCm 与 CPU 三套 x86_64 构建。
// 默认选 Vulkan：与 Windows 行为一致，且 AMD、NVIDIA、Intel 通用；
// 需要 ROCm 或纯 CPU 时在运行设置中切换后端。
export async function resolveSdCppInstall() {
  if (!IS_WINDOWS && PLATFORM !== "linux") {
    throw unsupported("stable-diffusion.cpp");
  }
  if (process.arch !== "x64") {
    throw unsupported("stable-diffusion.cpp");
  }
  const assets = SD_CPP_ASSETS[PLATFORM];
  const requested = runtimeSettings().sdCpp.backend;
  const flavor = Object.hasOwn(assets, requested) ? requested : "vulkan";
  const release = await latestGithubRelease("leejet/stable-diffusion.cpp");
  const version = String(release.tag_name ?? release.name ?? "");
  const candidates = flavor === "vulkan" ? ["vulkan", "cpu"] : [flavor];
  for (const candidate of candidates) {
    const asset = release.assets.find((item) => assets[candidate].test(String(item.name ?? "")));
    if (asset !== undefined) {
      return {
        label: `stable-diffusion.cpp ${version}（${platformLabel()} ${SD_CPP_FLAVOR_LABELS[candidate]}）`,
        version,
        url: asset.browser_download_url,
        sha256: digest(asset),
        bytes: Number(asset.size) || 0,
        archive: "zip",
        mirrors: ["https://ghfast.top/"],
        executables: ["sd-server", "sd-cli"],
        target: candidate,
      };
    }
  }
  throw new Error(
    `stable-diffusion.cpp ${version} 没有 ${platformLabel()} x86_64 ${SD_CPP_FLAVOR_LABELS[flavor]} 发行包`,
  );
}
