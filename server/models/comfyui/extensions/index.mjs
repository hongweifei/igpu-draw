// ComfyUI 加速扩展安装与动作：下载 GitHub 归档、安装依赖、切换注意力实现。
//
// 扩展源码按分支从 GitHub 下载 tar.gz 并解压到 ComfyUI 的 custom_nodes；
// 依赖使用 ComfyUI 实际使用的 Python 安装。同一时间只允许一个扩展安装，
// 仅在 ComfyUI 原本运行中时才停止并在完成后重新启动。

import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import * as comfyui from "../../../backends/comfyui.mjs";
import { HttpError } from "../../../core/http.mjs";
import { runtimeSettings, saveRuntimeSettings } from "../../../core/runtime-settings.mjs";
import { activeJobView } from "../../../generation/jobs.mjs";
import { startNunchakuInstall } from "../nunchaku.mjs";
import { installArchive, installPythonRequirements, lastLine } from "../process.mjs";
import { extensionById, repositoryArchiveUrl } from "./catalog.mjs";
import { startExtensionModelAction } from "./models.mjs";
import { modelTaskRunning } from "./model-tasks.mjs";
import { clearPythonInfoCache, comfyuiExtensionsStatus } from "./status.mjs";
import { currentInstallState, replaceInstallState, setState } from "./state.mjs";

const DOWNLOAD_TIMEOUT_MS = 120000;
const PIP_TIMEOUT_MS = 1200000;

function downloadProgress(label) {
  let total = 0;
  return (update) => {
    if (Number(update.total) > 0) {
      total = Number(update.total);
    }
    if (update.phase === "测速镜像" && typeof update.detail === "string") {
      setState({ detail: update.detail });
      return;
    }
    if (typeof update.received === "number" && total > 0) {
      const percent = Math.min(100, Math.floor((update.received / total) * 100));
      setState({ phase: "下载扩展", detail: `正在下载 ${label} ${percent}%…` });
    } else if (update.phase === "下载文件" && typeof update.detail === "string") {
      setState({ phase: "下载扩展", detail: `正在下载 ${label}…` });
    }
  };
}

async function downloadExtension(entry, home) {
  setState({ phase: "下载扩展", detail: `正在从 GitHub 下载 ${entry.label}（${entry.branch} 分支）…` });
  await installArchive({
    archiveUrl: repositoryArchiveUrl(entry),
    home,
    target: path.join(home, "custom_nodes", entry.target),
    marker: entry.marker,
    label: entry.label,
    tempPrefix: ".igpu-draw-extension-",
    archiveName: "extension.tar.gz",
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    onDownloadUpdate: downloadProgress(entry.label),
    onExtractStart: () => setState({ phase: "解压扩展", detail: `正在解压 ${entry.label}…` }),
    onExtractOutput: (value) => setState({ detail: lastLine(value) || `正在解压 ${entry.label}…` }),
  });
}

async function installRequirements(entry, python, home, target) {
  if (entry.requirements !== true) {
    return;
  }
  const requirements = path.join(target, "requirements.txt");
  if (!existsSync(requirements)) {
    return;
  }
  setState({ phase: "安装依赖", detail: `正在使用 ComfyUI 的 Python 安装 ${entry.label} 依赖…` });
  await installPythonRequirements(python, requirements, {
    cwd: home,
    timeoutMs: PIP_TIMEOUT_MS,
    onOutput: (value) => setState({ detail: lastLine(value) || `正在安装 ${entry.label} 依赖…` }),
  });
}

async function installExtension(entry, home, python) {
  setState({ phase: "检查环境", detail: "正在检查 ComfyUI 运行状态…" });
  const runtime = await comfyui.runtime();
  const wasRunning = runtime.running === true;
  if (activeJobView() !== null) {
    throw new Error("有生成作业正在运行，请先停止作业再安装扩展");
  }
  if (wasRunning) {
    comfyui.stop();
  }
  const target = path.join(home, "custom_nodes", entry.target);
  try {
    await downloadExtension(entry, home);
    try {
      await installRequirements(entry, python, home, target);
    } catch (error) {
      rmSync(target, { recursive: true, force: true });
      throw error;
    }
    if (wasRunning) {
      setState({ phase: "启动 ComfyUI", detail: "正在重新启动 ComfyUI 以加载扩展…" });
      await comfyui.start();
    }
    setState({
      phase: "完成",
      detail: wasRunning ? `${entry.label} 已安装，ComfyUI 已重新启动` : `${entry.label} 已安装（ComfyUI 未运行，无需重启）`,
    });
  } catch (error) {
    if (wasRunning && (await comfyui.runtime()).running === false) {
      await comfyui.start().catch(() => {});
    }
    throw error;
  }
}

export async function startExtensionInstall(input = {}) {
  const id = typeof input?.id === "string" ? input.id.trim() : "";
  if (id === "") {
    throw new HttpError(400, "缺少 ComfyUI 加速扩展标识");
  }
  const entry = extensionById(id);
  if (entry === null) {
    throw new HttpError(400, `未知的 ComfyUI 加速扩展：${id}`);
  }
  if (modelTaskRunning()) {
    throw new HttpError(409, "已有加速模型任务正在运行，请稍候");
  }
  if (currentInstallState().running) {
    if (currentInstallState().id === id) {
      return comfyuiExtensionsStatus();
    }
    const active = extensionById(currentInstallState().id);
    throw new HttpError(409, `已有扩展正在安装：${active?.label ?? currentInstallState().id}`);
  }
  const status = await comfyuiExtensionsStatus();
  const view = status.entries.find((item) => item.id === id);
  if (view === undefined) {
    throw new HttpError(400, `未知的 ComfyUI 加速扩展：${id}`);
  }
  const running = status.entries.find((item) => item.install?.running === true);
  if (running !== undefined) {
    if (running.id === id) {
      return status;
    }
    throw new HttpError(409, `已有扩展正在安装：${running.label ?? running.id}`);
  }
  if (!entry.installable) {
    throw new HttpError(422, view.reason || `${entry.label} 不支持本地安装`);
  }
  if (view.installed) {
    throw new HttpError(409, `${entry.label} 已安装`);
  }
  if (!view.supported) {
    throw new HttpError(422, view.reason || `${entry.label} 不支持当前环境`);
  }
  if (view.blocked) {
    const manual = view.manualInstruction === "" ? "" : `；${view.manualInstruction}`;
    throw new HttpError(422, `${view.reason}${manual}`);
  }
  if (entry.adapter === "nunchaku") {
    startNunchakuInstall();
    return comfyuiExtensionsStatus();
  }
  replaceInstallState({
    id,
    running: true,
    phase: "准备安装",
    detail: `正在准备安装 ${entry.label}…`,
    error: null,
    startedAt: Date.now(),
    finishedAt: 0,
  });
  void installExtension(entry, status.comfyuiHome, status.comfyuiPython)
    .catch((error) => setState({ error: error instanceof Error ? error.message : String(error) }))
    .finally(() => {
      clearPythonInfoCache();
      setState({ running: false, finishedAt: Date.now() });
    });
  return comfyuiExtensionsStatus();
}

export async function setExtensionAttention(input = {}) {
  const enabled = input?.enabled === true;
  const status = await comfyuiExtensionsStatus();
  const view = status.entries.find((entry) => entry.id === "sage-attention");
  if (view === undefined) {
    throw new HttpError(400, "未找到 SageAttention 扩展");
  }
  if (currentInstallState().running || modelTaskRunning()) {
    throw new HttpError(409, "已有扩展安装或加速模型任务正在运行，请稍后切换注意力实现");
  }
  if (enabled && view.supported !== true) {
    throw new HttpError(422, view.reason || "当前环境不支持 SageAttention");
  }
  const current = runtimeSettings();
  const attention = enabled ? "ck" : "auto";
  if (current.comfyui.attention === attention) {
    return status;
  }
  if (status.comfyuiRunning && activeJobView() !== null) {
    throw new HttpError(409, "有生成作业正在运行，请先停止作业再切换注意力实现");
  }
  saveRuntimeSettings({
    ...current,
    comfyui: { ...current.comfyui, attention },
  });
  if (status.comfyuiRunning) {
    comfyui.stop();
    try {
      await comfyui.start();
    } catch (error) {
      throw new HttpError(502, `注意力实现已保存，但 ComfyUI 重启失败：${error.message}`);
    }
  }
  return comfyuiExtensionsStatus();
}

export async function startExtensionModel(input = {}) {
  const id = typeof input?.extensionId === "string" ? input.extensionId.trim() : "";
  if (id === "") {
    throw new HttpError(400, "缺少加速扩展标识");
  }
  const entry = extensionById(id);
  if (entry === null) {
    throw new HttpError(400, `未知的 ComfyUI 加速扩展：${id}`);
  }
  if (currentInstallState().running) {
    const active = extensionById(currentInstallState().id);
    throw new HttpError(409, `已有扩展正在安装：${active?.label ?? currentInstallState().id}`);
  }
  if (modelTaskRunning()) {
    throw new HttpError(409, "已有加速模型任务正在运行，请稍候");
  }
  const status = await comfyuiExtensionsStatus();
  const view = status.entries.find((item) => item.id === id);
  if (view === undefined) {
    throw new HttpError(400, `未知的 ComfyUI 加速扩展：${id}`);
  }
  if (view.installed !== true) {
    throw new HttpError(422, `${entry.label} 尚未安装`);
  }
  if (view.supported !== true) {
    throw new HttpError(422, view.reason || `${entry.label} 不支持当前环境`);
  }
  if (view.blocked === true) {
    const manual = view.manualInstruction === "" ? "" : `；${view.manualInstruction}`;
    throw new HttpError(422, `${view.reason}${manual}`);
  }
  if (entry.id === "tensorrt" && activeJobView() !== null) {
    throw new HttpError(409, "有生成作业正在运行，请先停止作业再构建 TensorRT 引擎");
  }
  await startExtensionModelAction(entry, input, { home: status.comfyuiHome });
  return comfyuiExtensionsStatus();
}
