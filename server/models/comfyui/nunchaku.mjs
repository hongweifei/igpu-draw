// Nunchaku 插件与运行时安装:NVIDIA 官方 CUDA 与 AMD ROCm 社区分支。
//
// 插件从对应仓库的发布归档解压到 ComfyUI 的 custom_nodes,运行时安装到
// ComfyUI 实际使用的 Python 环境;NVIDIA 使用官方 wheel,AMD 使用
// nunchaku-rocm 与 ROCm 节点包。

import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import * as comfyui from "../../backends/comfyui.mjs";
import { hardwareProfile } from "../../core/hardware.mjs";
import { activeJobView } from "../../generation/jobs.mjs";
import { installedComfyuiHome } from "./paths.mjs";
import {
  collapseWhitespace,
  installArchive,
  installPythonRequirements,
  readPythonJson,
  runCommand,
} from "./process.mjs";

const NVIDIA_PLUGIN_REPOSITORY = "https://github.com/nunchaku-tech/ComfyUI-nunchaku";
const AMD_PLUGIN_REPOSITORY = "https://github.com/TwelveNights/ComfyUI-nunchaku-rocm";
const AMD_PLUGIN_TAG = "v2.0.0";
const VERSION_URL = "https://nunchaku.tech/cdn/nunchaku_versions.json";
const PLUGIN_NAMES = {
  nvidia: ["ComfyUI-nunchaku", "comfyui-nunchaku", "nunchaku_nodes"],
  amd: ["ComfyUI-nunchaku-rocm", "comfyui-nunchaku-rocm", "nunchaku_rocm_nodes"],
};

let installState = {
  running: false,
  phase: "idle",
  detail: "",
  error: null,
  startedAt: 0,
  finishedAt: 0,
  backend: "",
};

function pluginDirectory(home, backend) {
  const names = backend === "amd" || backend === "nvidia"
    ? PLUGIN_NAMES[backend]
    : [...PLUGIN_NAMES.nvidia, ...PLUGIN_NAMES.amd];
  for (const name of names) {
    const directory = path.join(home, "custom_nodes", name);
    if (existsSync(path.join(directory, "__init__.py"))) {
      return directory;
    }
  }
  return "";
}

function pluginTarget(home, backend) {
  return path.join(home, "custom_nodes", backend === "amd" ? "ComfyUI-nunchaku-rocm" : "ComfyUI-nunchaku");
}

function platformTag() {
  if (process.platform === "win32") {
    return "win_amd64";
  }
  if (process.platform === "linux") {
    return "linux_x86_64";
  }
  return "";
}

function cudaOf(torch) {
  const match = /\+cu(\d+)(?:\.(\d+))?/i.exec(torch);
  if (match === null) {
    return null;
  }
  if (match[2] !== undefined) {
    return `${Number(match[1])}.${Number(match[2])}`;
  }
  const digits = match[1];
  return digits.length >= 3
    ? `${Number(digits.slice(0, -1))}.${Number(digits.slice(-1))}`
    : `${Number(digits)}.0`;
}

function torchMinorOf(version) {
  const match = /^(\d+)\.(\d+)/.exec(String(version));
  return match === null ? "" : `${Number(match[1])}.${Number(match[2])}`;
}

function wheelRequirementOf(version) {
  const match = /\+cu(\d+)(?:\.(\d+))?torch(\d+\.\d+)/i.exec(String(version));
  if (match === null) {
    return null;
  }
  return {
    cuda: `${Number(match[1])}.${Number(match[2] ?? 0)}`,
    torch: match[3],
  };
}

async function wheelFor(config, python, torch, pythonVersionValue) {
  const platform = platformTag();
  if (platform === "") {
    throw new Error("Nunchaku 官方 wheel 目前只提供 Windows 与 Linux x86_64");
  }
  if (!config.supported_python.includes(pythonVersionValue)) {
    throw new Error(`Nunchaku 不支持 Python ${pythonVersionValue}`);
  }
  const version = config.versions?.[0];
  if (typeof version !== "string" || version === "") {
    throw new Error("Nunchaku 版本清单缺少稳定版本");
  }
  const response = await fetch(
    `https://api.github.com/repos/nunchaku-tech/nunchaku/releases/tags/v${version}`,
    {
      headers: { "User-Agent": "iGPU-Draw" },
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) {
    throw new Error(`读取 Nunchaku ${version} 发布资源失败：HTTP ${response.status}`);
  }
  const release = await response.json();
  const installedTorch = torchMinorOf(torch);
  const installedCuda = cudaOf(torch);
  const suffix = `-${pythonVersionValue}-${pythonVersionValue}-${platform}.whl`;
  const candidates = [];
  const available = new Set();
  for (const asset of release.assets ?? []) {
    const name = asset.name;
    if (typeof name !== "string" || !name.endsWith(suffix)) {
      continue;
    }
    const match = /\+cu(\d+)(?:\.(\d+))?torch(\d+)\.(\d+)/i.exec(name);
    if (match === null) {
      continue;
    }
    const cuda = `${Number(match[1])}.${Number(match[2] ?? 0)}`;
    const assetTorch = `${Number(match[3])}.${Number(match[4])}`;
    available.add(`torch${assetTorch}/cu${cuda}`);
    if (assetTorch !== installedTorch) {
      continue;
    }
    if (installedCuda !== null && cuda !== installedCuda) {
      continue;
    }
    const digest = typeof asset.digest === "string" && asset.digest.startsWith("sha256:")
      ? asset.digest.slice("sha256:".length).toLowerCase()
      : null;
    candidates.push({
      name,
      url: asset.browser_download_url,
      sha256: digest,
      torch: assetTorch,
      cuda,
    });
  }
  const selected = candidates[0];
  if (selected === undefined) {
    const combos = [...available].sort().join(", ") || "无";
    throw new Error(
      `没有与当前 PyTorch ${torch}、Python ${pythonVersionValue} 和 ${platform} 精确匹配的 Nunchaku wheel（可用组合：${combos}）。Nunchaku 二进制扩展必须与 PyTorch 次版本和 CUDA 版本一致，请安装匹配的 PyTorch 或升级 Nunchaku。`,
    );
  }
  return {
    version,
    filename: selected.name,
    url: selected.url,
    sha256: selected.sha256,
  };
}

function pythonInfoScript() {
  return [
    "import json, sys, importlib.metadata as m",
    "info = {'python': f'cp{sys.version_info.major}{sys.version_info.minor}'}",
    "try:",
    " import torch",
    " info['torch'] = torch.__version__",
    " info['hip'] = getattr(torch.version, 'hip', None)",
    " info['cuda'] = getattr(torch.version, 'cuda', None)",
    "except Exception as error:",
    " info['error'] = str(error)",
    "for key, dist in [('nvidia', 'nunchaku'), ('amd', 'nunchaku-rocm')]:",
    " try:",
    "  info[key] = m.version(dist)",
    " except Exception:",
    "  pass",
    "print(json.dumps(info))",
  ].join("\n");
}

function pythonInfo(python) {
  return readPythonJson(python, pythonInfoScript(), 20000);
}

function backendFor(info) {
  if (typeof info?.hip === "string" && info.hip !== "") {
    return "amd";
  }
  if (info?.cuda !== null && info?.cuda !== undefined && String(info.cuda) !== "") {
    return "nvidia";
  }
  return "";
}

export async function nunchakuStatus() {
  const home = installedComfyuiHome();
  const python = home === "" ? "" : comfyui.pythonExecutable(home);
  const info = python === "" ? {} : await pythonInfo(python);
  const backend = backendFor(info);
  const plugin = home === "" ? "" : pluginDirectory(home, backend);
  const version = backend === "amd" ? info.amd : backend === "nvidia" ? info.nvidia : "";
  const runtime = await comfyui.runtime();
  const hardware = hardwareProfile();
  const supported = backend === "amd" || backend === "nvidia";
  const torch = typeof info.torch === "string" ? info.torch : "";
  const requirement = backend === "nvidia" ? wheelRequirementOf(version) : null;
  let runtimeCompatible = true;
  let runtimeIssue = "";
  if (requirement !== null && torch !== "") {
    const installedTorch = torchMinorOf(torch);
    const installedCuda = cudaOf(torch);
    if (
      requirement.torch !== installedTorch
      || (installedCuda !== null && requirement.cuda !== installedCuda)
    ) {
      runtimeCompatible = false;
      runtimeIssue = `Nunchaku ${version} 需要 PyTorch ${requirement.torch} / CUDA ${requirement.cuda}，当前为 PyTorch ${torch}；请更换匹配的 PyTorch 或 Nunchaku 版本`;
    }
  }
  return {
    comfyuiHome: home,
    comfyuiRunning: runtime.running,
    pluginInstalled: plugin !== "",
    pluginPath: plugin,
    backendInstalled: typeof version === "string" && version !== "",
    backendVersion: typeof version === "string" ? version : "",
    backend,
    backendLabel: backend === "amd" ? "AMD ROCm" : backend === "nvidia" ? "NVIDIA CUDA" : "未检测到 GPU 后端",
    torch,
    runtimeCompatible,
    runtimeIssue,
    python,
    supported,
    reason: supported
      ? ""
      : backend === "amd"
        ? "当前 ComfyUI 不是 ROCm PyTorch 环境"
        : backend === "nvidia"
          ? "当前 ComfyUI 不是 CUDA PyTorch 环境"
          : "当前 ComfyUI Python 未检测到 CUDA 或 ROCm PyTorch",
    hardware: `${hardware.vendorLabel}${hardware.name === "" ? "" : ` · ${hardware.name}`}`,
    install: { ...installState },
  };
}

function setState(patch) {
  installState = { ...installState, ...patch };
  if (typeof installState.detail === "string" && installState.detail.length > 2000) {
    installState.detail = installState.detail.slice(-2000);
  }
}

function downloadProgress(phase, label) {
  let total = 0;
  return (update) => {
    if (Number(update.total) > 0) {
      total = Number(update.total);
    }
    if (update.phase === "测速镜像" && typeof update.detail === "string") {
      setState({ phase, detail: update.detail });
      return;
    }
    if (typeof update.received === "number" && total > 0) {
      const percent = Math.min(100, Math.floor((update.received / total) * 100));
      setState({ phase, detail: `正在下载 ${label} ${percent}%…` });
    }
  };
}

async function downloadPlugin(home, backend, version) {
  if (backend === "nvidia" && (typeof version !== "string" || version === "")) {
    throw new Error("没有可用的 Nunchaku 插件版本");
  }
  const label = backend === "amd" ? "ComfyUI-nunchaku-rocm" : "ComfyUI-nunchaku";
  const archiveUrl = backend === "amd"
    ? `${AMD_PLUGIN_REPOSITORY}/archive/refs/tags/${AMD_PLUGIN_TAG}.tar.gz`
    : `${NVIDIA_PLUGIN_REPOSITORY}/archive/refs/tags/v${version}.tar.gz`;
  const target = pluginTarget(home, backend);
  setState({ phase: "安装插件", detail: `正在下载 ${label}…` });
  await installArchive({
    archiveUrl,
    home,
    target,
    marker: "__init__.py",
    label,
    tempPrefix: ".igpu-draw-plugin-",
    archiveName: "plugin.tar.gz",
    timeoutMs: 120000,
    onDownloadUpdate: downloadProgress("安装插件", label),
    onExtractStart: () => setState({ phase: "安装插件", detail: `正在解压 ${label}…` }),
    onExtractOutput: (value) => setState({ detail: collapseWhitespace(value) || `正在解压 ${label}…` }),
  });
  return target;
}

async function installRequirements(python, home, plugin, label) {
  const requirements = path.join(plugin, "requirements.txt");
  if (!existsSync(requirements)) {
    return;
  }
  setState({ phase: "安装插件依赖", detail: `正在安装 ${label} 依赖…` });
  await installPythonRequirements(python, requirements, {
    cwd: home,
    timeoutMs: 900000,
    onOutput: (value) => setState({ detail: collapseWhitespace(value) || `正在安装 ${label} 依赖…` }),
  });
}

async function installNvidia(home, python, info, pluginBefore) {
  setState({ phase: "检查版本", detail: "正在读取 Nunchaku 版本清单…" });
  const versionResponse = await fetch(VERSION_URL, { signal: AbortSignal.timeout(20000) });
  if (!versionResponse.ok) {
    throw new Error(`读取 Nunchaku 版本清单失败：HTTP ${versionResponse.status}`);
  }
  const versionConfig = await versionResponse.json();
  const pythonVersionValue = typeof info.python === "string" ? info.python : "";
  const torch = typeof info.torch === "string" ? info.torch : "";
  const wheel = await wheelFor(versionConfig, python, torch, pythonVersionValue);
  let plugin = pluginBefore;
  if (plugin === "") {
    plugin = await downloadPlugin(home, "nvidia", wheel.version);
    await installRequirements(python, home, plugin, "ComfyUI-nunchaku");
  }
  const wheelDir = mkdtempSync(path.join(home, ".igpu-draw-wheel-"));
  const wheelFile = path.join(wheelDir, wheel.filename);
  try {
    setState({
      phase: "安装运行时",
      detail: `正在下载 Nunchaku ${wheel.version}（${wheel.filename}）…`,
    });
    await downloadStandalone(wheel.url, wheelFile, {
      signal: AbortSignal.timeout(1800000),
      expectedSha256: wheel.sha256,
      onUpdate: downloadProgress("安装运行时", wheel.filename),
    });
    setState({
      phase: "安装运行时",
      detail: `正在安装 Nunchaku ${wheel.version}（${wheel.filename}）…`,
    });
    await runCommand(
      python,
      ["-m", "pip", "install", "--upgrade", "--disable-pip-version-check", "--progress-bar", "off", wheelFile],
      {
        cwd: home,
        timeoutMs: 1200000,
        formatOutput: collapseWhitespace,
        onOutput: (value) => setState({ detail: value || "正在安装 Nunchaku wheel…" }),
      },
    );
  } finally {
    rmSync(wheelDir, { recursive: true, force: true });
  }
}

async function installAmd(home, python, pluginBefore) {
  setState({ phase: "安装插件", detail: "正在准备 AMD ROCm Nunchaku…" });
  let plugin = pluginBefore;
  if (plugin === "") {
    plugin = await downloadPlugin(home, "amd", "");
  }
  await installRequirements(python, home, plugin, "ComfyUI-nunchaku-rocm");
  setState({ phase: "安装运行时", detail: "正在安装 nunchaku-rocm…" });
  await runCommand(
    python,
    ["-m", "pip", "install", "--upgrade", "--disable-pip-version-check", "--progress-bar", "off", "nunchaku-rocm>=2.0.0,<3"],
    {
      cwd: home,
      timeoutMs: 1200000,
      formatOutput: collapseWhitespace,
      onOutput: (value) => setState({ detail: value || "正在安装 nunchaku-rocm…" }),
    },
  );
  setState({ phase: "配置 ROCm", detail: "正在检查 Triton 与 ROCm SDK…" });
  await runCommand(python, ["install.py"], {
    cwd: plugin,
    timeoutMs: 900000,
    formatOutput: collapseWhitespace,
    onOutput: (value) => setState({ detail: value || "正在配置 ROCm 环境…" }),
  });
}

async function install() {
  const home = installedComfyuiHome();
  if (home === "") {
    throw new Error("没有找到 ComfyUI 安装目录");
  }
  const python = comfyui.pythonExecutable(home);
  const info = await pythonInfo(python);
  const backend = backendFor(info);
  if (backend === "") {
    throw new Error("ComfyUI 当前不是 CUDA 或 ROCm PyTorch 环境");
  }
  const runtime = await comfyui.runtime();
  if (activeJobView() !== null) {
    throw new Error("有生成作业正在运行，请先停止作业再安装 Nunchaku");
  }
  const pluginBefore = pluginDirectory(home, backend);
  setState({ phase: "准备安装", detail: `正在准备 ${backend === "amd" ? "AMD ROCm" : "NVIDIA CUDA"} Nunchaku…`, backend });
  if (runtime.running) {
    comfyui.stop();
  }
  try {
    if (backend === "amd") {
      await installAmd(home, python, pluginBefore);
    } else {
      await installNvidia(home, python, info, pluginBefore);
    }
    setState({ phase: "启动 ComfyUI", detail: "正在重新启动 ComfyUI 以加载 Nunchaku…" });
    await comfyui.start();
    setState({ phase: "完成", detail: `Nunchaku ${backend === "amd" ? "AMD ROCm" : "NVIDIA CUDA"} 已安装` });
  } catch (error) {
    if (runtime.running && (await comfyui.runtime()).running === false) {
      await comfyui.start().catch(() => {});
    }
    throw error;
  }
}

export function startNunchakuInstall() {
  if (installState.running) {
    return nunchakuStatus();
  }
  installState = {
    running: true,
    phase: "准备安装",
    detail: "正在准备 Nunchaku 安装…",
    error: null,
    startedAt: Date.now(),
    finishedAt: 0,
    backend: "",
  };
  void install()
    .catch((error) => {
      setState({ error: String(error.message ?? error) });
    })
    .finally(() => {
      setState({ running: false, finishedAt: Date.now() });
    });
  return nunchakuStatus();
}
