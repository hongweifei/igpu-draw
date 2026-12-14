// AMD Ryzen AI 安装探测。
//
// Ryzen AI Software 把 GenAI-SD 放在版本目录里，Python 环境放在同级的
// ryzen-ai-<版本> 目录。工作台不自管这套运行时：引擎面板识别官方安装，
// 生成时按需调用 GenAI-SD 的命令行入口。
//
// 官方安装程序目前只有 Windows 版本；Linux 的 Ryzen AI NPU flow 与 VigenFlow
// 使用不同的 XRT 渠道，工作台没有可直接沿用的 GenAI-SD 布局，因此保持 Windows-only。

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

const PROGRAM_FILES = process.env.ProgramFiles ?? "C:\\Program Files";
const INSTALL_ROOT = path.join(PROGRAM_FILES, "RyzenAI");
const RUN_ENTRY = path.join("GenAI-SD", "test", "run.py");

function directoryEntries(directory) {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

function versionParts(name) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(name);
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
}

// 版本目录按数值从新到旧排列，界面与生成都选最新安装。
function compareVersions(left, right) {
  const leftParts = versionParts(left);
  const rightParts = versionParts(right);
  if (leftParts === null || rightParts === null) {
    return right.localeCompare(left);
  }
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] !== rightParts[index]) {
      return rightParts[index] - leftParts[index];
    }
  }
  return 0;
}

// 官方安装目录：<Program Files>/RyzenAI/<版本>/GenAI-SD/test/run.py。
export function ryzenAiInstallDirs() {
  if (process.platform !== "win32") {
    return [];
  }
  return directoryEntries(INSTALL_ROOT)
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(INSTALL_ROOT, entry.name))
    .filter((directory) => existsSync(path.join(directory, RUN_ENTRY)))
    .sort((left, right) => compareVersions(path.basename(left), path.basename(right)));
}

function findVenv(installDir) {
  const version = path.basename(installDir);
  const parent = path.dirname(installDir);
  const candidates = [];
  const exact = path.join(parent, `ryzen-ai-${version}`);
  if (existsSync(path.join(exact, "Scripts", "python.exe"))) {
    candidates.push(exact);
  }
  for (const entry of directoryEntries(parent)) {
    if (!entry.isDirectory() || !entry.name.startsWith("ryzen-ai-")) {
      continue;
    }
    const directory = path.join(parent, entry.name);
    if (directory !== exact && existsSync(path.join(directory, "Scripts", "python.exe"))) {
      candidates.push(directory);
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  return candidates.sort((left, right) => compareVersions(
    path.basename(left).replace(/^ryzen-ai-/, ""),
    path.basename(right).replace(/^ryzen-ai-/, ""),
  ))[0];
}

// 把安装目录展开成命令行所需的路径；缺 Python 环境时明确返回缺失项。
export function ryzenAiEnvironment(installDir) {
  const venv = findVenv(installDir);
  return {
    installDir,
    version: path.basename(installDir),
    genaiDir: path.join(installDir, "GenAI-SD"),
    runEntry: path.join(installDir, RUN_ENTRY),
    venv,
    python: venv === null ? null : path.join(venv, "Scripts", "python.exe"),
  };
}
