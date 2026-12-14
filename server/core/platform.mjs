// 平台差异集中在这里：家目录展开与系统文件管理器的打开命令。
//
// 打开目录/文件时只调用系统自带命令：Windows 用 explorer.exe，macOS 用 open，
// 其他平台用 xdg-open。命令缺失或启动即失败时返回可读错误与目标路径，绝不
// 抛出未处理的异常；调用方不会因为桌面环境不可用而崩溃。

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const PLATFORM = process.platform;
export const IS_WINDOWS = PLATFORM === "win32";
export const IS_MACOS = PLATFORM === "darwin";
export const IS_LINUX = PLATFORM === "linux";

// 平台名称同时用于界面提示，避免前端各自猜 process.platform。
export function platformLabel(platform = PLATFORM) {
  if (platform === "win32") {
    return "Windows";
  }
  if (platform === "darwin") {
    return "macOS";
  }
  if (platform === "linux") {
    return "Linux";
  }
  return platform;
}

// 只展开当前用户的家目录写法（~、~/x、~\x）；~user 保持原样。
export function expandHome(value, home = os.homedir()) {
  if (typeof value !== "string" || value === "" || !value.startsWith("~")) {
    return value;
  }
  if (value === "~") {
    return home;
  }
  const next = value[1];
  if (next !== "/" && next !== "\\") {
    return value;
  }
  return path.join(home, value.slice(2));
}

function pathModule(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

// 文件系统名称比较策略：Windows 默认不区分大小写，macOS 默认不区分，
// Linux 区分。路径分隔符统一成 "/" 后再比较。
export function fsCaseInsensitive(platform = PLATFORM) {
  return platform === "win32" || platform === "darwin";
}

export function normalizeFsText(value, platform = PLATFORM) {
  const text = String(value ?? "").replace(/\\/g, "/");
  return fsCaseInsensitive(platform) ? text.toLowerCase() : text;
}

export function canonicalFsPath(value, platform = PLATFORM) {
  const paths = pathModule(platform);
  const resolved = paths.resolve(value);
  return fsCaseInsensitive(platform) ? resolved.toLowerCase() : resolved;
}

// 打开目录或文件时使用的命令；平台可显式传入，便于静态验证。
export function openCommand(target, platform = PLATFORM) {
  const resolved = pathModule(platform).resolve(expandHome(target));
  const command = platform === "win32" ? "explorer.exe" : platform === "darwin" ? "open" : "xdg-open";
  return { command, args: [resolved], path: resolved };
}

// 在文件管理器中定位文件：Windows 选中文件，macOS 在 Finder 中显示，
// Linux 没有等价的选中参数，改为打开所在目录。
export function revealCommand(target, platform = PLATFORM) {
  const paths = pathModule(platform);
  const resolved = paths.resolve(expandHome(target));
  let exists = false;
  let isDirectory = false;
  try {
    const info = statSync(resolved);
    exists = true;
    isDirectory = info.isDirectory();
  } catch {
    exists = false;
  }
  const command = platform === "win32" ? "explorer.exe" : platform === "darwin" ? "open" : "xdg-open";
  if (!exists) {
    // 目标已删除时改为打开所在目录。
    return { command, args: [paths.dirname(resolved)], path: resolved };
  }
  if (platform === "win32") {
    return { command, args: [isDirectory ? resolved : `/select,${resolved}`], path: resolved };
  }
  if (platform === "darwin") {
    return { command, args: isDirectory ? [resolved] : ["-R", resolved], path: resolved };
  }
  return {
    command,
    args: [isDirectory ? resolved : paths.dirname(resolved)],
    path: resolved,
  };
}

// explorer.exe 的退出码即使打开成功也可能是 1，因此 Windows 只判断能否启动。
const CHECK_EXIT_PLATFORMS = new Set(["linux", "darwin", "freebsd", "openbsd", "sunos"]);
const LAUNCH_GRACE_MS = 500;

function launch({ command, args }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { detached: false, stdio: "ignore", windowsHide: true });
    } catch (error) {
      resolve({ opened: false, error: error.message });
      return;
    }
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.unref();
      resolve(value);
    };
    child.once("error", (error) => finish({ opened: false, error: error.message }));
    child.once("exit", (code, signal) => {
      if (code === 0 || !CHECK_EXIT_PLATFORMS.has(PLATFORM)) {
        finish({ opened: true });
        return;
      }
      finish({ opened: false, error: `${command} 退出码 ${code ?? signal}` });
    });
    // 命令仍在运行说明已经交给桌面环境处理，不再等待它退出。
    timer = setTimeout(() => finish({ opened: true }), LAUNCH_GRACE_MS);
  });
}

// 打开目录或文件；返回 { opened, path, command, error? }。
export async function openPath(target, platform = PLATFORM) {
  return launchCommand(openCommand(target, platform));
}

// 在文件管理器中定位；目录直接打开，文件在 Linux 上打开所在目录。
export async function revealPath(target, platform = PLATFORM) {
  return launchCommand(revealCommand(target, platform));
}

async function launchCommand(selected) {
  if (typeof selected.path !== "string" || selected.path === "") {
    return { opened: false, path: "", command: selected.command, error: "缺少要打开的路径" };
  }
  return { ...(await launch(selected)), path: selected.path, command: selected.command };
}
