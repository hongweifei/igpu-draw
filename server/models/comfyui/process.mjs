// ComfyUI Python 与归档安装公共流程：子进程执行、Python 环境 JSON 读取、
// pip 依赖安装与 GitHub 源码归档解压。
//
// 扩展安装与 Nunchaku 安装共享同一套超时、日志截断与临时目录清理规则。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { downloadStandalone } from "../../downloads/standalone.mjs";

const MAX_LOG = 4000;
const MAX_DETAIL = 2000;

export function lastLine(value, maximum = MAX_DETAIL) {
  const text = typeof value === "string" ? value : String(value ?? "");
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line !== "");
  return (lines.at(-1) ?? "").slice(0, maximum);
}

export function clampError(value, maximum = MAX_DETAIL) {
  const text = String(value ?? "");
  if (text.length <= maximum) {
    return text;
  }
  return `${text.slice(0, 400)}…${text.slice(-(maximum - 401))}`;
}

export function collapseWhitespace(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LOG);
}

export function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let settled = false;
    const formatOutput = options.formatOutput ?? ((value) => value);
    const onData = (chunk) => {
      output = `${output}${chunk}`.slice(-MAX_LOG);
      options.onOutput?.(formatOutput(output));
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const timer = options.timeoutMs === undefined
      ? null
      : setTimeout(() => {
        if (!settled) {
          child.kill();
        }
      }, options.timeoutMs);
    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`${command} 退出码 ${code}${output === "" ? "" : `：${output.slice(-1200)}`}`));
      }
    });
  });
}

export async function readPythonJson(python, script, timeoutMs = 20000) {
  try {
    const output = await runCommand(python, ["-c", script], { timeoutMs });
    const line = output.trim().split(/\r?\n/).pop() ?? "";
    return JSON.parse(line);
  } catch (error) {
    return { error: String(error.message ?? error) };
  }
}

export async function installPythonRequirements(python, requirements, { cwd, timeoutMs, onOutput } = {}) {
  await runCommand(
    python,
    ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "-r", requirements],
    { cwd, timeoutMs, onOutput },
  );
}

export async function installArchive({
  archiveUrl,
  home,
  target,
  marker,
  label,
  tempPrefix,
  archiveName = "archive.tar.gz",
  timeoutMs = 120000,
  onDownloadUpdate,
  onExtractStart,
  onExtractOutput,
}) {
  const tempRoot = mkdtempSync(path.join(home, tempPrefix));
  const archive = path.join(tempRoot, archiveName);
  try {
    await downloadStandalone(archiveUrl, archive, {
      signal: AbortSignal.timeout(timeoutMs),
      onUpdate: onDownloadUpdate,
    });
    onExtractStart?.();
    await runCommand("tar", ["-xzf", archive, "-C", tempRoot], {
      cwd: home,
      timeoutMs,
      onOutput: onExtractOutput,
    });
    const entry = readdirSync(tempRoot, { withFileTypes: true })
      .find((item) => item.isDirectory() && existsSync(path.join(tempRoot, item.name, marker)));
    if (entry === undefined) {
      throw new Error(`解压 ${label} 后没有找到 ${marker} 入口`);
    }
    mkdirSync(path.dirname(target), { recursive: true });
    rmSync(target, { recursive: true, force: true });
    renameSync(path.join(tempRoot, entry.name), target);
    if (!existsSync(path.join(target, marker))) {
      rmSync(target, { recursive: true, force: true });
      throw new Error(`安装 ${label} 后没有找到 ${marker} 入口`);
    }
    return target;
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}
