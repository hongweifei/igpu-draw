// Nunchaku 插件与运行时安装：ComfyUI 自定义节点、匹配 wheel 与重启。
//
// 安装只使用官方仓库和官方版本清单；插件安装在 ComfyUI custom_nodes，
// Nunchaku wheel 安装到 ComfyUI 实际使用的 Python 环境。

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { hardwareProfile } from "../core/hardware.mjs";
import { engineHome } from "../engines/registry.mjs";
import { activeJobView } from "../generation/jobs.mjs";
import * as comfyui from "../backends/comfyui.mjs";

const PLUGIN_URL = "https://github.com/nunchaku-tech/ComfyUI-nunchaku.git";
const VERSION_URL = "https://nunchaku.tech/cdn/nunchaku_versions.json";
const PLUGIN_NAMES = ["ComfyUI-nunchaku", "comfyui-nunchaku", "nunchaku_nodes"];
const MAX_LOG = 4000;

let installState = {
  running: false,
  phase: "idle",
  detail: "",
  error: null,
  startedAt: 0,
  finishedAt: 0,
};

function comfyHome() {
  const home = engineHome("comfyui");
  return home !== "" && existsSync(home) ? home : "";
}

function pluginDirectory(home) {
  for (const name of PLUGIN_NAMES) {
    const directory = path.join(home, "custom_nodes", name);
    if (existsSync(path.join(directory, "__init__.py"))) {
      return directory;
    }
  }
  return "";
}

function cloneDirectory(home) {
  return path.join(home, "custom_nodes", "ComfyUI-nunchaku");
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

function pythonVersion(python) {
  return run(python, ["-c", "import sys; print(f'cp{sys.version_info.major}{sys.version_info.minor}')"], { timeoutMs: 10000 })
    .then((value) => value.trim());
}

function torchVersion(python) {
  return run(python, ["-c", "import importlib.metadata as m; print(m.version('torch'))"], { timeoutMs: 15000 })
    .then((value) => value.trim());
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
    candidates.push({
      name,
      url: asset.browser_download_url,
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
  };
}

async function detectBackend(python) {
  try {
    const value = await run(
      python,
      ["-c", "import importlib.metadata as m; print(m.version('nunchaku'))"],
      { timeoutMs: 15000 },
    );
    return value.trim();
  } catch {
    return "";
  }
}

export async function nunchakuStatus() {
  const home = comfyHome();
  const plugin = home === "" ? "" : pluginDirectory(home);
  const python = home === "" ? "" : comfyui.pythonExecutable(home);
  const backend = python === "" ? "" : await detectBackend(python);
  const runtime = await comfyui.runtime();
  const hardware = hardwareProfile();
  return {
    comfyuiHome: home,
    comfyuiRunning: runtime.running,
    pluginInstalled: plugin !== "",
    pluginPath: plugin,
    backendInstalled: backend !== "",
    backendVersion: backend,
    python,
    supported: hardware.vendor === "nvidia",
    hardware: `${hardware.vendorLabel}${hardware.name === "" ? "" : ` · ${hardware.name}`}`,
    install: { ...installState },
  };
}

function setState(patch) {
  installState = { ...installState, ...patch };
}

async function install() {
  const home = comfyHome();
  if (home === "") {
    throw new Error("没有找到 ComfyUI 安装目录");
  }
  const python = comfyui.pythonExecutable(home);
  const runtime = await comfyui.runtime();
  if (activeJobView() !== null) {
    throw new Error("有生成作业正在运行，请先停止作业再安装 Nunchaku");
  }
  const pluginBefore = pluginDirectory(home);
  setState({ phase: "准备安装", detail: "检查 ComfyUI 运行状态…" });
  if (runtime.running) {
    comfyui.stop();
  }
  try {
    setState({ phase: "检查版本", detail: "正在读取 Nunchaku 版本清单…" });
    const versionResponse = await fetch(VERSION_URL, { signal: AbortSignal.timeout(20000) });
    if (!versionResponse.ok) {
      throw new Error(`读取 Nunchaku 版本清单失败：HTTP ${versionResponse.status}`);
    }
    const versionConfig = await versionResponse.json();
    const pythonValue = await pythonVersion(python);
    const torch = await torchVersion(python);
    const wheel = wheelFor(versionConfig, python, torch, pythonValue);
    if (pluginBefore === "") {
      setState({ phase: "安装插件", detail: "正在获取 ComfyUI-nunchaku…" });
      const target = cloneDirectory(home);
      mkdirSync(path.dirname(target), { recursive: true });
      await run("git", ["clone", "--depth", "1", "--branch", `v${wheel.version}`, PLUGIN_URL, target], {
        cwd: home,
        timeoutMs: 300000,
        onOutput: (value) => setState({ detail: value || "正在获取 ComfyUI-nunchaku…" }),
      });
      const requirements = path.join(target, "requirements.txt");
      if (existsSync(requirements)) {
        setState({ phase: "安装插件依赖", detail: "正在安装 ComfyUI-nunchaku 依赖…" });
        await run(
          python,
          ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "-r", requirements],
          {
            cwd: home,
            timeoutMs: 600000,
            onOutput: (value) => setState({ detail: value || "正在安装 ComfyUI-nunchaku 依赖…" }),
          },
        );
      }
    }
    setState({
      phase: "安装运行时",
      detail: `正在安装 Nunchaku ${wheel.version}（${wheel.filename}）…`,
    });
    await run(
      python,
      ["-m", "pip", "install", "--upgrade", "--disable-pip-version-check", "--progress-bar", "off", wheel.url],
      {
        cwd: home,
        timeoutMs: 900000,
        onOutput: (value) => setState({ detail: value || "正在安装 Nunchaku wheel…" }),
      },
    );
    setState({ phase: "启动 ComfyUI", detail: "正在重新启动 ComfyUI 以加载 Nunchaku…" });
    await comfyui.start();
    setState({ phase: "完成", detail: "Nunchaku 插件与运行时已安装" });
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
