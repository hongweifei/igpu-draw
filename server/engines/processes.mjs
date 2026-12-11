// 端口占用与进程回收的通用手法。
//
// 工作台重启后，上一次启动的后端会变成孤儿进程并继续占着端口。
// 只结束自己 spawn 过的进程不够用：停止引擎时要按端口把占用者一并回收，
// 回收之前先确认那个进程确实属于这个引擎，不能误伤别的程序。

import { spawnSync } from "node:child_process";
import { sleep } from "../core/util.mjs";

// 进程的命令行，用来确认占用端口的进程属于哪个引擎。
function processCommandLine(pid) {
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  return typeof result.stdout === "string" ? result.stdout : "";
}

// 端口的监听进程号；给定关键字时只认命令行包含该关键字的进程。
export function portOwnerPid(port, keyword = null) {
  const result = spawnSync("netstat", ["-ano"], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return null;
  }
  for (const line of result.stdout.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 5 || columns[0] !== "TCP" || columns[3] !== "LISTENING") {
      continue;
    }
    if (!columns[1].endsWith(`:${port}`)) {
      continue;
    }
    const pid = Number(columns[4]);
    if (!Number.isInteger(pid) || pid <= 0) {
      continue;
    }
    if (keyword !== null && !processCommandLine(pid).toLowerCase().includes(keyword.toLowerCase())) {
      continue;
    }
    return pid;
  }
  return null;
}

// 连同整棵进程树一起结束。
export function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }
  spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { windowsHide: true, stdio: "ignore" });
}

// 等待端口真正空出来；超时返回 false。
export async function waitPortReleased(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (portOwnerPid(port) === null) {
      return true;
    }
    await sleep(200);
  }
  return portOwnerPid(port) === null;
}