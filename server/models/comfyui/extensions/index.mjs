// ComfyUI 加速扩展：状态检查、GitHub 归档安装与 ComfyUI 启停。
//
// 扩展源码按分支从 GitHub 下载 tar.gz 并解压到 ComfyUI 的
// custom_nodes；依赖使用 ComfyUI 实际使用的 Python 安装。同一时间只允许
// 一个扩展安装，仅在 ComfyUI 原本运行中时才停止并在完成后重新启动。

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import * as comfyui from "../../../backends/comfyui.mjs";
import { HttpError } from "../../../core/http.mjs";
import { downloadStandalone } from "../../../downloads/standalone.mjs";
import { runtimeSettings, saveRuntimeSettings } from "../../../core/runtime-settings.mjs";
import { engineHome } from "../../../engines/registry.mjs";
import { activeJobView } from "../../../generation/jobs.mjs";
import { nunchakuStatus, startNunchakuInstall } from "../../nunchaku.mjs";
import { EXTENSIONS, extensionById, repositoryArchiveUrl } from "./catalog.mjs";
import { modelIntegrationView, modelTaskRunning, startExtensionModelAction } from "./models.mjs";
import {
  backendFromTorch,
  backendLabel,
  extensionAvailability,
  idleInstallState,
  installStateFor,
  platformLabel,
} from "./runtime.mjs";

const MAX_LOG = 4000;
const MAX_DETAIL = 2000;
const MAX_ERROR = 2000;
const INFO_TIMEOUT_MS = 20000;
const DOWNLOAD_TIMEOUT_MS = 120000;
const PIP_TIMEOUT_MS = 1200000;
const INFO_CACHE_MS = 15000;
const MIGRAPHX_DIRECTORIES = ["/opt/rocm/lib", "/usr/lib", "/usr/lib/x86_64-linux-gnu", "/usr/local/lib"];

let installState = { id: "", ...idleInstallState() };
const pythonInfoCache = new Map();

function comfyHome() {
  const home = engineHome("comfyui");
  return home !== "" && existsSync(home) ? home : "";
}

function lastLine(value) {
  const text = typeof value === "string" ? value : String(value ?? "");
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line !== "");
  return (lines.at(-1) ?? "").slice(0, MAX_DETAIL);
}

function clampError(value) {
  const text = String(value ?? "");
  if (text.length <= MAX_ERROR) {
    return text;
  }
  return `${text.slice(0, 400)}…${text.slice(-(MAX_ERROR - 401))}`;
}

function setState(patch) {
  installState = { ...installState, ...patch };
  if (typeof installState.detail === "string") {
    installState.detail = lastLine(installState.detail);
  }
  if (typeof installState.error === "string") {
    installState.error = clampError(installState.error);
  }
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: process.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let settled = false;
    const onData = (chunk) => {
      output = `${output}${chunk}`.slice(-MAX_LOG);
      options.onOutput?.(output);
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

function pythonInfoScript() {
  return [
    "import json, importlib.util, sys",
    "info = {'python': f'cp{sys.version_info.major}{sys.version_info.minor}'}",
    "try:",
    " import torch",
    " info['torch'] = torch.__version__",
    " info['cuda'] = getattr(torch.version, 'cuda', None)",
    " info['hip'] = getattr(torch.version, 'hip', None)",
    "except Exception as error:",
    " info['error'] = str(error)",
    "def has_module(name):",
    " try:",
    "  return importlib.util.find_spec(name) is not None",
    " except Exception:",
    "  return False",
    "info['comfy_kitchen'] = has_module('comfy_kitchen')",
    "print(json.dumps(info))",
  ].join("\n");
}

async function readPythonInfo(python) {
  if (python === "") {
    return {};
  }
  const cached = pythonInfoCache.get(python);
  if (cached !== undefined && Date.now() - cached.at < INFO_CACHE_MS) {
    return cached.info;
  }
  let info;
  try {
    const output = await run(python, ["-c", pythonInfoScript()], { timeoutMs: INFO_TIMEOUT_MS });
    const line = output.trim().split(/\r?\n/).pop() ?? "";
    info = JSON.parse(line);
  } catch (error) {
    info = { error: String(error.message ?? error) };
  }
  pythonInfoCache.set(python, { at: Date.now(), info });
  return info;
}

function migraphxPrerequisite() {
  for (const directory of MIGRAPHX_DIRECTORIES) {
    let names;
    try {
      names = readdirSync(directory);
    } catch {
      continue;
    }
    const match = names.find((name) => name.startsWith("libmigraphx"));
    if (match !== undefined) {
      return { available: true, path: path.join(directory, match) };
    }
  }
  return { available: false, path: "" };
}

function entryStatusText(entry, availability, installed, install) {
  if (install.running) {
    return `正在安装：${install.phase}`;
  }
  if (install.error) {
    return "上次安装失败";
  }
  if (installed) {
    return "已安装";
  }
  if (availability.blocked) {
    return `已阻止：${availability.reason}`;
  }
  if (!availability.supported) {
    return `不支持：${availability.reason}`;
  }
  if (!entry.installable) {
    return availability.reason || "不支持本地安装";
  }
  return "可安装";
}

function nunchakuEntryView(entry, status) {
  const installed = status.pluginInstalled === true && status.backendInstalled === true;
  const supported = status.supported === true;
  const version = typeof status.backendVersion === "string" ? status.backendVersion : "";
  const backend = typeof status.backendLabel === "string" ? status.backendLabel : "";
  return {
    id: entry.id,
    label: entry.label,
    description: entry.description,
    note: [entry.note, backend === "" ? "" : `当前后端：${backend}`].filter((value) => value !== "").join(" "),
    kind: entry.kind,
    installable: entry.installable,
    supported,
    installed,
    blocked: false,
    reason: supported ? "" : status.reason ?? "",
    manualInstruction: supported ? "" : status.reason ?? "",
    prerequisite: null,
    install: status.install ?? idleInstallState(),
    status: installed
      ? ["已安装", version === "" ? "" : `Nunchaku ${version}`, backend].filter((value) => value !== "").join(" · ")
      : supported
        ? "可安装"
        : `不支持：${status.reason ?? "当前环境不支持 Nunchaku"}`,
  };
}

function extensionEntryView(entry, context, home, migraphx) {
  const availability = extensionAvailability(entry, context);
  const installed = entry.kind === "attention"
    ? availability.supported && context.comfyKitchen === true
    : entry.marker !== undefined && context.homeAvailable && existsSync(path.join(home, "custom_nodes", entry.target, entry.marker));
  const prerequisite = entry.prerequisite === undefined
    ? null
    : {
      id: entry.prerequisite.id,
      label: entry.prerequisite.label,
      available: migraphx.available,
      path: migraphx.path,
      manual: entry.prerequisite.manual,
    };
  const install = installStateFor(installState, entry.id);
  const attentionEnabled = entry.kind === "attention"
    && availability.supported
    && context.attentionMode === "ck";
  const statusText = entry.kind === "attention"
    ? attentionEnabled
      ? "已启用：ComfyUI CK（SageAttention）"
      : availability.supported
        ? "可启用：ComfyUI CK（SageAttention）"
        : `不支持：${availability.reason}`
    : entryStatusText(entry, availability, installed, install);
  return {
    id: entry.id,
    label: entry.label,
    description: entry.description,
    note: entry.note,
    kind: entry.kind,
    installable: entry.installable,
    supported: availability.supported,
    installed,
    blocked: availability.blocked,
    reason: availability.reason,
    manualInstruction: availability.manualInstruction,
    prerequisite,
    ...(entry.kind === "attention"
      ? {
        comfyKitchen: context.comfyKitchen === true,
        attention: {
          manageable: true,
          enabled: attentionEnabled,
          mode: context.attentionMode,
          comfyKitchen: context.comfyKitchen === true,
        },
      }
      : {}),
    install,
    status: statusText,
  };
}

export async function comfyuiExtensionsStatus() {
  const home = comfyHome();
  const python = home === "" ? "" : comfyui.pythonExecutable(home);
  const info = python === "" ? {} : await readPythonInfo(python);
  const backend = backendFromTorch(info);
  const platform = process.platform;
  const migraphx = migraphxPrerequisite();
  const runtime = await comfyui.runtime();
  const nunchaku = EXTENSIONS.some((entry) => entry.adapter === "nunchaku")
    ? await nunchakuStatus()
    : null;
  const reason = home === ""
    ? "未找到 ComfyUI 安装目录"
    : backend === "unknown"
      ? typeof info.error === "string" && info.error !== ""
        ? `无法检测 ComfyUI 的 PyTorch 后端：${info.error}`
        : "当前 ComfyUI Python 未检测到 CUDA 或 ROCm PyTorch 后端"
      : "";
  const attentionSetting = runtimeSettings().comfyui.attention;
  const attentionMode = attentionSetting === "ck" && (backend === "cuda" || backend === "rocm")
    ? "ck"
    : attentionSetting === "pytorch"
      ? "pytorch"
      : "auto";
  const context = {
    homeAvailable: home !== "",
    backend,
    platform,
    comfyKitchen: info.comfy_kitchen === true,
    attentionMode,
    prerequisiteAvailable: migraphx.available,
  };
  const entries = await Promise.all(EXTENSIONS.map(async (entry) => {
    const view = entry.adapter === "nunchaku"
      ? nunchakuEntryView(entry, nunchaku)
      : extensionEntryView(entry, context, home, migraphx);
    return {
      ...view,
      model: modelIntegrationView(entry, {
        home,
        installed: view.installed === true,
        supported: view.supported === true,
      }),
    };
  }));
  return {
    comfyuiHome: home,
    comfyuiRunning: runtime.running === true,
    comfyuiPython: python,
    torch: typeof info.torch === "string" ? info.torch : "",
    backend,
    backendLabel: backendLabel(backend),
    platform,
    platformLabel: platformLabel(platform),
    attentionMode,
    reason,
    entries,
  };
}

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
  const archiveUrl = repositoryArchiveUrl(entry);
  const target = path.join(home, "custom_nodes", entry.target);
  const tempRoot = mkdtempSync(path.join(home, ".igpu-draw-extension-"));
  const archive = path.join(tempRoot, "extension.tar.gz");
  setState({ phase: "下载扩展", detail: `正在从 GitHub 下载 ${entry.label}（${entry.branch} 分支）…` });
  try {
    await downloadStandalone(archiveUrl, archive, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      onUpdate: downloadProgress(entry.label),
    });
    setState({ phase: "解压扩展", detail: `正在解压 ${entry.label}…` });
    await run("tar", ["-xzf", archive, "-C", tempRoot], {
      cwd: home,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      onOutput: (value) => setState({ detail: lastLine(value) || `正在解压 ${entry.label}…` }),
    });
    const directory = readdirSync(tempRoot, { withFileTypes: true })
      .find((item) => item.isDirectory() && existsSync(path.join(tempRoot, item.name, entry.marker)));
    if (directory === undefined) {
      throw new Error(`解压 ${entry.label} 后没有找到 ${entry.marker} 入口`);
    }
    mkdirSync(path.dirname(target), { recursive: true });
    rmSync(target, { recursive: true, force: true });
    renameSync(path.join(tempRoot, directory.name), target);
    if (!existsSync(path.join(target, entry.marker))) {
      rmSync(target, { recursive: true, force: true });
      throw new Error(`安装 ${entry.label} 后没有找到 ${entry.marker} 入口`);
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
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
  await run(
    python,
    ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "-r", requirements],
    {
      cwd: home,
      timeoutMs: PIP_TIMEOUT_MS,
      onOutput: (value) => setState({ detail: lastLine(value) || `正在安装 ${entry.label} 依赖…` }),
    },
  );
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
  if (installState.running) {
    if (installState.id === id) {
      return comfyuiExtensionsStatus();
    }
    const active = extensionById(installState.id);
    throw new HttpError(409, `已有扩展正在安装：${active?.label ?? installState.id}`);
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
  installState = {
    id,
    running: true,
    phase: "准备安装",
    detail: `正在准备安装 ${entry.label}…`,
    error: null,
    startedAt: Date.now(),
    finishedAt: 0,
  };
  void installExtension(entry, status.comfyuiHome, status.comfyuiPython)
    .catch((error) => setState({ error: error instanceof Error ? error.message : String(error) }))
    .finally(() => {
      pythonInfoCache.clear();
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
  if (installState.running || modelTaskRunning()) {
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
  if (installState.running) {
    const active = extensionById(installState.id);
    throw new HttpError(409, `已有扩展正在安装：${active?.label ?? installState.id}`);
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
