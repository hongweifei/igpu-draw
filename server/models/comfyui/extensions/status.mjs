// ComfyUI 加速扩展状态：检查 Python/PyTorch 后端、依赖与每个扩展的可用性。
//
// 状态检查只读取安装目录与 Python 环境，不修改扩展；安装状态来自 state.mjs。

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import * as comfyui from "../../../backends/comfyui.mjs";
import { platformLabel } from "../../../core/platform.mjs";
import { runtimeSettings } from "../../../core/runtime-settings.mjs";
import { nunchakuStatus } from "../nunchaku.mjs";
import { installedComfyuiHome } from "../paths.mjs";
import { readPythonJson } from "../process.mjs";
import { EXTENSIONS } from "./catalog.mjs";
import { modelIntegrationView } from "./models.mjs";
import {
  backendFromTorch,
  backendLabel,
  extensionAvailability,
  idleInstallState,
  installStateFor,
} from "./runtime.mjs";
import { currentInstallState } from "./state.mjs";

const INFO_TIMEOUT_MS = 20000;
const INFO_CACHE_MS = 15000;
const MIGRAPHX_DIRECTORIES = ["/opt/rocm/lib", "/usr/lib", "/usr/lib/x86_64-linux-gnu", "/usr/local/lib"];
const pythonInfoCache = new Map();

export function clearPythonInfoCache() {
  pythonInfoCache.clear();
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
  const info = await readPythonJson(python, pythonInfoScript(), INFO_TIMEOUT_MS);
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
  const compatibilityIssue = typeof status.runtimeIssue === "string" ? status.runtimeIssue : "";
  const compatible = status.runtimeCompatible !== false;
  const installed = compatible && status.pluginInstalled === true && status.backendInstalled === true;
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
    blocked: !compatible,
    compatibilityIssue,
    reason: compatible ? (supported ? "" : status.reason ?? "") : compatibilityIssue,
    manualInstruction: !compatible || supported ? "" : status.reason ?? "",
    prerequisite: null,
    install: status.install ?? idleInstallState(),
    status: installed
      ? ["已安装", version === "" ? "" : `Nunchaku ${version}`, backend].filter((value) => value !== "").join(" · ")
      : !compatible
        ? `运行时不兼容：${compatibilityIssue}`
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
  const install = installStateFor(currentInstallState(), entry.id);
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
  const home = installedComfyuiHome();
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
