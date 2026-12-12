// GitHub 发行版解析：查询最新版本，并选出 Windows 安装资产。
//
// Node 的证书链在部分 Windows 环境无法访问 GitHub API，失败时使用 PowerShell
// 的系统证书库重试。查询结果在进程内缓存，版本检查与安装共用。

import { spawnSync } from "node:child_process";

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
    if (process.platform !== "win32") {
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

export async function resolveVigenflowInstall() {
  const release = await latestGithubRelease("jia1217/vigenflow");
  const version = String(release.tag_name ?? release.name ?? "");
  const asset = release.assets.find((item) => /^vgf_.+_windows_amd64\.zip$/i.test(String(item.name ?? "")));
  if (asset === undefined) {
    throw new Error(`VigenFlow ${version} 没有 Windows 发行包`);
  }
  return {
    label: `VigenFlow ${version}`,
    version,
    url: asset.browser_download_url,
    sha256: digest(asset),
    bytes: Number(asset.size) || 0,
    mirrors: ["https://ghfast.top/"],
  };
}

export async function resolveSdCppInstall() {
  const release = await latestGithubRelease("leejet/stable-diffusion.cpp");
  const version = String(release.tag_name ?? release.name ?? "");
  const asset = release.assets.find((item) => /^sd-.*-bin-win-vulkan-x64\.zip$/i.test(String(item.name ?? "")));
  if (asset === undefined) {
    throw new Error(`stable-diffusion.cpp ${version} 没有 Windows Vulkan 发行包`);
  }
  return {
    label: `stable-diffusion.cpp ${version}`,
    version,
    url: asset.browser_download_url,
    sha256: digest(asset),
    bytes: Number(asset.size) || 0,
    mirrors: ["https://ghfast.top/"],
  };
}
