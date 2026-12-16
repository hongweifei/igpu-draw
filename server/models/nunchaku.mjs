// Nunchaku 插件与运行时安装:NVIDIA 官方 CUDA 与 AMD ROCm 社区分支。
//
// 插件从对应仓库的发布归档解压到 ComfyUI 的 custom_nodes,运行时安装到
// ComfyUI 实际使用的 Python 环境;NVIDIA 使用官方 wheel,AMD 使用
// nunchaku-rocm 与 ROCm 节点包。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { downloadStandalone } from "../downloads/standalone.mjs";
import { hardwareProfile } from "../core/hardware.mjs";
import { engineHome } from "../engines/registry.mjs";
import { activeJobView } from "../generation/jobs.mjs";
import * as comfyui from "../backends/comfyui.mjs";

const NVIDIA_PLUGIN_REPOSITORY = "https://github.com/nunchaku-tech/ComfyUI-nunchaku";
const AMD_PLUGIN_REPOSITORY = "https://github.com/TwelveNights/ComfyUI-nunchaku-rocm";
const AMD_PLUGIN_TAG = "v2.0.0";
const VERSION_URL = "https://nunchaku.tech/cdn/nunchaku_versions.json";
const PLUGIN_NAMES = {
  nvidia: ["ComfyUI-nunchaku", "comfyui-nunchaku", "nunchaku_nodes"],
  amd: ["ComfyUI-nunchaku-rocm", "comfyui-nunchaku-rocm", "nunchaku_rocm_nodes"],
};
const MAX_LOG = 4000;

let installState = {
  running: false,
  phase: "idle",
  detail: "",
  error: null,
  startedAt: 0,
  finishedAt: 0,
  backend: "",
};

function comfyHome() {
  const home = engineHome("comfyui");
  return home !== "" && existsSync(home) ? home : "";
}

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

function commandLine(value) {
  return value.replace(/\s+/g, " ").trim().slice(0, MAX_LOG);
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
      options.onOutput?.(commandLine(output));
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

function compareVersion(left, right) {
  const a = left.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const b = right.split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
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

export async function wheelFor(config, python, torch, pythonVersionValue) {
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
  const installedTorch = torch.split("+")[0].split(".").slice(0, 2).join(".");
  const installedCuda = cudaOf(torch);
  const suffix = `-${pythonVersionValue}-${pythonVersionValue}-${platform}.whl`;
  const candidates = [];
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
    const assetTorch = `${match[3]}.${match[4]}`;
    if (compareVersion(assetTorch, installedTorch) > 0) {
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
      cudaMatch: installedCuda !== null && cuda === installedCuda ? 1 : 0,
    });
  }
  candidates.sort((left, right) => {
    if (left.cudaMatch !== right.cudaMatch) {
      return right.cudaMatch - left.cudaMatch;
    }
    return compareVersion(right.torch, left.torch) || compareVersion(right.cuda, left.cuda);
  });
  const selected = candidates[0];
  if (selected === undefined) {
    throw new Error(`没有与 PyTorch ${torch}、Python ${pythonVersionValue} 和 ${platform} 匹配的 Nunchaku wheel`);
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

async function pythonInfo(python) {
  try {
    const output = await run(python, ["-c", pythonInfoScript()], { timeoutMs: 20000 });
    const line = output.trim().split(/\r?\n/).pop() ?? "";
    return JSON.parse(line);
  } catch (error) {
    return { error: String(error.message ?? error) };
  }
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
  const home = comfyHome();
  const python = home === "" ? "" : comfyui.pythonExecutable(home);
  const info = python === "" ? {} : await pythonInfo(python);
  const backend = backendFor(info);
  const plugin = home === "" ? "" : pluginDirectory(home, backend);
  const version = backend === "amd" ? info.amd : backend === "nvidia" ? info.nvidia : "";
  const runtime = await comfyui.runtime();
  const hardware = hardwareProfile();
  const supported = backend === "amd" || backend === "nvidia";
  return {
    comfyuiHome: home,
    comfyuiRunning: runtime.running,
    pluginInstalled: plugin !== "",
    pluginPath: plugin,
    backendInstalled: typeof version === "string" && version !== "",
    backendVersion: typeof version === "string" ? version : "",
    backend,
    backendLabel: backend === "amd" ? "AMD ROCm" : backend === "nvidia" ? "NVIDIA CUDA" : "未检测到 GPU 后端",
    torch: typeof info.torch === "string" ? info.torch : "",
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
  const tempRoot = mkdtempSync(path.join(home, ".igpu-draw-plugin-"));
  const archive = path.join(tempRoot, "plugin.tar.gz");
  setState({ phase: "安装插件", detail: `正在下载 ${label}…` });
  try {
    await downloadStandalone(archiveUrl, archive, {
      signal: AbortSignal.timeout(120000),
      onUpdate: downloadProgress("安装插件", label),
    });
    setState({ phase: "安装插件", detail: `正在解压 ${label}…` });
    await run("tar", ["-xzf", archive, "-C", tempRoot], {
      cwd: home,
      timeoutMs: 120000,
      onOutput: (value) => setState({ detail: value || `正在解压 ${label}…` }),
    });
    const entry = readdirSync(tempRoot, { withFileTypes: true })
      .find((item) => item.isDirectory() && existsSync(path.join(tempRoot, item.name, "__init__.py")));
    if (entry === undefined) {
      throw new Error(`解压 ${label} 后没有找到插件入口`);
    }
    mkdirSync(path.dirname(target), { recursive: true });
    if (existsSync(target)) {
      rmSync(target, { recursive: true, force: true });
    }
    renameSync(path.join(tempRoot, entry.name), target);
    return target;
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function installRequirements(python, home, plugin, label) {
  const requirements = path.join(plugin, "requirements.txt");
  if (!existsSync(requirements)) {
    return;
  }
  setState({ phase: "安装插件依赖", detail: `正在安装 ${label} 依赖…` });
  await run(
    python,
    ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "-r", requirements],
    {
      cwd: home,
      timeoutMs: 900000,
      onOutput: (value) => setState({ detail: value || `正在安装 ${label} 依赖…` }),
    },
  );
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
    await run(
      python,
      ["-m", "pip", "install", "--upgrade", "--disable-pip-version-check", "--progress-bar", "off", wheelFile],
      {
        cwd: home,
        timeoutMs: 1200000,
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
  await run(
    python,
    ["-m", "pip", "install", "--upgrade", "--disable-pip-version-check", "--progress-bar", "off", "nunchaku-rocm>=2.0.0,<3"],
    {
      cwd: home,
      timeoutMs: 1200000,
      onOutput: (value) => setState({ detail: value || "正在安装 nunchaku-rocm…" }),
    },
  );
  setState({ phase: "配置 ROCm", detail: "正在检查 Triton 与 ROCm SDK…" });
  await run(python, ["install.py"], {
    cwd: plugin,
    timeoutMs: 900000,
    onOutput: (value) => setState({ detail: value || "正在配置 ROCm 环境…" }),
  });
}

async function install() {
  const home = comfyHome();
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
