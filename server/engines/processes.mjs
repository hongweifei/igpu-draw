// 端口占用与进程回收的通用手法。
//
// 工作台重启后，上一次启动的后端会变成孤儿进程并继续占着端口。
// 只结束自己 spawn 过的进程不够用：停止引擎时要按端口把占用者一并回收，
// 回收之前先确认那个进程确实属于这个引擎，不能误伤别的程序。
//
// Windows 使用 netstat + PowerShell，macOS/Linux 使用 lsof 或 ss。

import { spawnSync } from "node:child_process";
import { sleep } from "../core/util.mjs";

function processCommandLine(pid) {
  const command = process.platform === "win32"
    ? {
      file: "powershell.exe",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
    }
    : { file: "ps", args: ["-p", String(pid), "-o", "command="] };
  const result = spawnSync(command.file, command.args, {
    encoding: "utf8",
    windowsHide: true,
  });
  return typeof result.stdout === "string" ? result.stdout : "";
}

function keywordMatches(pid, keyword) {
  return keyword === null || processCommandLine(pid).toLowerCase().includes(keyword.toLowerCase());
}

function windowsPortOwner(port, keyword) {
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
    if (Number.isInteger(pid) && pid > 0 && keywordMatches(pid, keyword)) {
      return pid;
    }
  }
  return null;
}

function unixPortOwner(port, keyword) {
  const lsof = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
    encoding: "utf8",
  });
  if (lsof.status === 0 && typeof lsof.stdout === "string") {
    for (const line of lsof.stdout.split(/\r?\n/)) {
      const pid = Number(line.trim());
      if (Number.isInteger(pid) && pid > 0 && keywordMatches(pid, keyword)) {
        return pid;
      }
    }
  }

  const ss = spawnSync("ss", ["-ltnp"], { encoding: "utf8" });
  if (ss.status !== 0 || typeof ss.stdout !== "string") {
    return null;
  }
  for (const line of ss.stdout.split(/\r?\n/)) {
    if (!line.includes(`:${port}`) || !line.includes("LISTEN")) {
      continue;
    }
    const match = /pid=(\d+)/.exec(line);
    if (match === null) {
      continue;
    }
    const pid = Number(match[1]);
    if (Number.isInteger(pid) && pid > 0 && keywordMatches(pid, keyword)) {
      return pid;
    }
  }
  return null;
}

// 端口的监听进程号；给定关键字时只认命令行包含该关键字的进程。
export function portOwnerPid(port, keyword = null) {
  return process.platform === "win32"
    ? windowsPortOwner(port, keyword)
    : unixPortOwner(port, keyword);
}

// 连同整棵进程树一起结束。Linux 上 VigenFlow 的 vgf-serve 会拉起 run.exe
// worker，只结束父进程会把 worker 留在 NPU 上，所以先按 ppid 收集后代。
function processTree(pid) {
  const result = spawnSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8", timeout: 4000 });
  if (result.status !== 0 || typeof result.stdout !== "string") {
    return [pid];
  }
  const children = new Map();
  for (const line of result.stdout.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length !== 2) {
      continue;
    }
    const child = Number(columns[0]);
    const parent = Number(columns[1]);
    if (!Number.isInteger(child) || !Number.isInteger(parent)) {
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(child);
    children.set(parent, list);
  }
  const tree = [];
  const queue = [pid];
  while (queue.length > 0) {
    const current = queue.shift();
    tree.push(current);
    queue.push(...(children.get(current) ?? []));
  }
  return tree;
}

function signalAll(pids, signal) {
  for (const target of pids) {
    try {
      process.kill(target, signal);
    } catch {
      // 进程已经退出。
    }
  }
}

export function killTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { windowsHide: true, stdio: "ignore" });
    return;
  }
  const tree = processTree(pid);
  signalAll(tree, "SIGTERM");
  signalAll(tree, "SIGKILL");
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
