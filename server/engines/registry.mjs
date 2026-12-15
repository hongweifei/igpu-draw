// 推理引擎注册表与安装位置解析。
//
// 工作台自管引擎：每个引擎在运行设置指定的引擎目录（默认项目内 engines）下的
// 同名子目录里，找不到时依次看本机设置与已知的外部安装目录。
// 引擎路径保存在 SQLite 的本机设置中，由设置界面维护。

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { enginesRoot } from "../core/runtime-settings.mjs";
import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";
import { expandHome } from "../core/platform.mjs";
import { engineCompatible as hardwareEngineCompatible, hardwareProfile } from "../core/hardware.mjs";
import { resolveSdCppInstall, resolveVigenflowInstall } from "./releases.mjs";
import { resolveThennoiseInstall } from "./thenoise-release.mjs";
import {
  executableName,
  PLATFORM,
  platformLabel,
  platformValue,
} from "./platform.mjs";
import { ryzenAiInstallDirs } from "./ryzenai.mjs";

const LOCAL_APP_DATA = process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
const APP_DATA = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");

// ComfyCLI 把最近工作区写入 config.ini；默认工作区之外也要能自动发现。
function comfyCliWorkspace() {
  const home = os.homedir();
  const configs = [
    path.join(home, ".config", "comfy-cli", "config.ini"),
    path.join(APP_DATA, "comfy-cli", "config.ini"),
    path.join(APP_DATA, "ComfyCLI", "config.ini"),
    path.join(home, "Library", "Application Support", "comfy-cli", "config.ini"),
  ];
  for (const file of configs) {
    if (!existsSync(file)) {
      continue;
    }
    let text;
    try {
      text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    } catch {
      continue;
    }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#") || line.startsWith(";")) {
        continue;
      }
      const match = /^recent_workspace\s*=\s*(.+)$/i.exec(line);
      if (match === null) {
        continue;
      }
      const value = match[1].trim().replace(/^["']|["']$/g, "");
      if (value === "") {
        continue;
      }
      const expanded = expandHome(value);
      return path.normalize(path.isAbsolute(expanded) ? expanded : path.resolve(home, expanded));
    }
  }
  return null;
}

function comfyuiExternalDirs() {
  const home = os.homedir();
  const recent = comfyCliWorkspace();
  const candidates = [
    ...(recent === null ? [] : [recent]),
    // ComfyCLI 的默认工作区是 ~/comfy，ComfyUI 仓库位于 ~/comfy/ComfyUI。
    path.join(home, "comfy", "ComfyUI"),
    ...(process.platform === "win32"
      ? [
        path.join(LOCAL_APP_DATA, "Comfy-Desktop", "ComfyUI-Installs", "ComfyUI", "ComfyUI"),
        path.join(LOCAL_APP_DATA, "Programs", "ComfyUI", "resources", "ComfyUI"),
        path.join(LOCAL_APP_DATA, "ComfyUI"),
        path.join(APP_DATA, "ComfyUI"),
        path.join(home, "ComfyUI"),
        path.join(home, "ComfyUI_windows_portable", "ComfyUI"),
        path.join(home, "Downloads", "ComfyUI_windows_portable", "ComfyUI"),
        path.join(home, "Documents", "ComfyUI"),
        "C:\\ComfyUI",
        "C:\\ComfyUI_windows_portable\\ComfyUI",
      ]
      : []),
    ...(process.platform === "darwin"
      ? [path.join(home, "ComfyUI"), path.join(home, "Documents", "ComfyUI")]
      : []),
    ...(process.platform === "linux"
      ? [path.join(home, "ComfyUI"), path.join(home, "comfyui"), "/opt/ComfyUI"]
      : []),
  ];
  return [...new Set(candidates.filter((item) => typeof item === "string" && item !== ""))];
}

export function engineSupported(engine) {
  return engine.platforms === undefined || engine.platforms.includes(PLATFORM);
}
export const ENGINE_MANIFEST = ".igpu-draw-engine.json";

// 引擎清单：标识、名称、端口、健康检查路径、安装目录里必须存在的文件。
export const ENGINES = [
  {
    id: "thenoise",
    label: "TheNoise",
    port: 8002,
    health: "/health",
    marker: platformValue({ win32: "python.exe", linux: "bin/thenoise" }),
    versionFile: platformValue({ win32: "version.txt", linux: "BUILD-INFO.txt" }),
    // BUILD-INFO.txt 不只是版本号；优先找 TheNoise/version 行，找不到时
    // version.mjs 会退回第一条带语义版本的行。
    versionPattern: /thenoise[^\r\n]*?(\d+\.\d+\.\d+)/i,
    note: "AMD ROCm / NVIDIA CUDA 指令式编辑，Anima Turbo 走这条通道",
    platforms: ["win32", "linux"],
    vendors: ["amd", "nvidia"],
    install: {
      label: platformValue({ win32: "TheNoise 官方 Windows 发行包", linux: "TheNoise 官方 Linux 发行包" }),
      resolve: resolveThennoiseInstall,
    },
    installHint: platformValue({
      win32: "按显卡选择 TheNoise 官方 Windows 包：NVIDIA 用 CUDA，AMD 用 gfx；也可以在引擎面板指定已有运行时",
      linux: "自动匹配 TheNoise 官方 Linux CUDA/gfx 包；系统需 libgomp1、libatomic1 与 amdgpu 驱动，大包按分片下载；识别失败可在运行设置中填写 TheNoise 目标",
    }),
  },
  {
    id: "sd-cpp",
    label: "stable-diffusion.cpp",
    port: 1235,
    health: "/sdcpp/v1/models/status",
    marker: executableName("sd-server"),
    versionCommand: ["--version"],
    versionCommandPattern: /commit\s+([0-9a-f]+)/i,
    note: platformValue({
      win32: "按需启动的 Vulkan 权重通道，AMD、NVIDIA 与 Intel 通用",
      linux: "按需启动的 Vulkan/ROCm/CPU 权重通道，AMD、NVIDIA 与 Intel 通用",
    }),
    platforms: ["win32", "linux"],
    install: {
      label: platformValue({
        win32: "stable-diffusion.cpp 官方 Windows Vulkan 构建",
        linux: "stable-diffusion.cpp 官方 Linux Vulkan/ROCm/CPU 构建",
      }),
      resolve: resolveSdCppInstall,
    },
    installHint: platformValue({
      win32: "安装官方 Windows Vulkan 构建；启动时按需加载权重",
      linux: "默认安装 Vulkan 构建，需系统 libvulkan.so.1 与 GPU ICD（Ubuntu 24.04 级 glibc）；可在运行设置中切换 ROCm 或 CPU 构建",
    }),
  },
  {
    id: "openvino",
    label: "OpenVINO GenAI",
    port: 11284,
    health: "/health",
    marker: platformValue({ win32: "Scripts/python.exe", linux: "bin/python" }),
    versionCommand: ["-c", "import openvino_genai; print(openvino_genai.__version__)"],
    versionCommandPattern: /(\d+\.\d+\.\d+)/,
    note: "Intel GPU / NPU / CPU 原生推理，加载 OpenVINO IR 模型目录",
    platforms: ["win32", "linux"],
    vendors: ["intel"],
    install: {
      kind: "python",
      label: "OpenVINO GenAI Python 运行时",
      packages: ["openvino-genai", "pillow"],
    },
    installHint: platformValue({
      win32: "工作台会在 engines/openvino 创建虚拟环境并安装 openvino-genai；也可在引擎面板指定已有环境路径",
      linux: "工作台会在 engines/openvino 创建 Python venv 并安装 openvino-genai；需要 Intel GPU/NPU 驱动，也可在引擎面板指定已有环境路径",
    }),
  },
  {
    id: "comfyui",
    label: "ComfyUI",
    port: 8188,
    health: "/system_stats",
    marker: "main.py",
    versionFile: "comfyui_version.py",
    versionPattern: /__version__\s*=\s*["']([^"']+)/,
    note: "节点化工作流，按本机 PyTorch 后端使用 CUDA、ROCm、XPU 或 Metal",
    install: null,
    installHint: "安装 ComfyUI 并准备对应厂商的 PyTorch：NVIDIA 用 CUDA，AMD 用 ROCm，Intel 用 XPU，macOS 用 Metal。无 GUI 服务器可用 uv tool install comfy-cli，再 comfy install；默认 ~/comfy/ComfyUI 会被自动发现",
    external: comfyuiExternalDirs(),
  },
  {
    id: "vigenflow",
    label: "VigenFlow",
    port: 11283,
    health: "/health",
    marker: platformValue({ win32: "start_windows.bat", linux: "server_running/vgf-serve" }),
    versionFile: "VERSION",
    note: "AMD NPU 加速，FLUX.2 Klein 4B 走这条通道",
    platforms: ["win32", "linux"],
    cpuVendors: ["amd"],
    // 程序包放在引擎目录的 runtime 子目录，权重根在程序包目录的上一级：
    // 服务端与权重准备工具都按这个相对位置解析权重，两边必须落在同一个目录。
    packageSubdir: "runtime",
    weightsRel: "../all_model_weights",
    install: {
      label: platformValue({
        win32: "VigenFlow 官方 Windows 发行包",
        linux: "VigenFlow 官方 Ubuntu XDNA2 发行包",
      }),
      resolve: resolveVigenflowInstall,
    },
    installHint: platformValue({
      win32: "官方 Windows 包；需要 AMD XDNA2 NPU 与对应驱动",
      linux: "官方 Ubuntu 包；需 Ubuntu 24.04 x86_64、AMD XDNA2 NPU、XRT 2.21+、libboost-program-options1.83.0 等系统库；视频模型另需 ffmpeg（完整依赖见 README）",
    }),
  },
  {
    id: "ryzenai",
    label: "Ryzen AI",
    port: null,
    health: null,
    marker: "GenAI-SD/test/run.py",
    note: "AMD NPU 官方 GenAI-SD，按需载入参数量化模型",
    platforms: ["win32"],
    cpuVendors: ["amd"],
    versionFromDirectory: true,
    managedLabel: "AMD Ryzen AI Software",
    onDemand: true,
    install: null,
    installHint: platformValue({
      win32: "用 AMD Ryzen AI Software 官方安装程序安装；工作台直接调用 GenAI-SD，无需在引擎目录内另装",
      linux: "Ryzen AI 当前仅提供 Windows 官方安装；Linux 官方 NPU flow 与现有 GenAI-SD 后端不兼容",
    }),
    external: ryzenAiInstallDirs(),
  },
];

export function enginesDir() {
  return enginesRoot();
}

// 本机设置：{"thenoise": "D:\\engines\\thenoise", "vigenflow": "D:\\engines\\vigenflow\\runtime"}
function configuredPaths() {
  const parsed = readMachineSetting("engines", {});
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("引擎路径设置格式不正确");
  }
  return parsed;
}

// 将引擎目录写入本机设置。保留其他引擎的配置，只更新当前项。
export async function configureEnginePath(engine, rawPath) {
  const value = typeof rawPath === "string" ? rawPath.trim().replace(/^"(.*)"$/, "$1") : "";
  if (value === "") {
    throw new Error("请填写引擎目录");
  }
  const directory = path.resolve(expandHome(value));
  if (!existsSync(path.join(directory, engine.marker))) {
    throw new Error(`目录中缺少 ${engine.marker}：${directory}`);
  }
  const config = configuredPaths();
  config[engine.id] = directory;
  writeMachineSetting("engines", config);
  return { directory };
}

// 引擎权重目录：跟着程序包走，放在程序包目录的上一级。
// 服务端把每个模型的权重解析为「权重根 + 权重目录名」，权重根与程序包分家后，
// 参考图编辑用的工作进程会去别处找权重，所以这里只按程序包位置推导。
export function engineWeights(engine) {
  if (engine.weightsRel === undefined) {
    return null;
  }
  const location = locateEngine(engine);
  if (location === null) {
    return null;
  }
  return path.resolve(location.directory, engine.weightsRel);
}

// 引擎的程序包目录：自管目录下的引擎子目录，部分引擎再带一层子目录。
function enginePackageDir(engine) {
  const base = path.join(enginesDir(), engine.id);
  return engine.packageSubdir === undefined ? base : path.join(base, engine.packageSubdir);
}

// 解析一个引擎的安装位置，返回目录与来源；找不到返回 null。
export function locateEngine(engine) {
  if (!engineSupported(engine)) {
    return null;
  }
  const configured = configuredPaths()[engine.id];
  const configuredPath = typeof configured === "string"
    ? configured
    : (typeof configured === "object" && configured !== null ? configured.path : null);
  const candidates = [
    { directory: enginePackageDir(engine), source: "工作台自管" },
    { directory: configuredPath, source: "配置指定" },
    ...(engine.external ?? []).map((directory) => ({ directory, source: "外部安装" })),
  ];
  for (const candidate of candidates) {
    if (candidate.directory === undefined || candidate.directory === null) {
      continue;
    }
    if (existsSync(path.join(candidate.directory, engine.marker))) {
      return { directory: candidate.directory, source: candidate.source };
    }
  }
  return null;
}

export function engineCompatible(engine) {
  return hardwareEngineCompatible(engine, hardwareProfile());
}

export function findEngine(id) {
  return ENGINES.find((engine) => engine.id === id) ?? null;
}

// 引擎必须装好才能启动：缺了就明确说缺什么、该放哪。
export function requireEngine(id) {
  const engine = findEngine(id);
  if (engine === null) {
    throw new Error(`未登记的引擎：${id}`);
  }
  if (!engineSupported(engine)) {
    throw new Error(`${engine.label} 不支持当前平台：${platformLabel()}`);
  }
  if (!engineCompatible(engine)) {
    throw new Error(`${engine.label} 与当前硬件不匹配`);
  }
  const location = locateEngine(engine);
  if (location === null) {
    throw new Error(
      `${engine.label} 未安装：把运行时放到 ${path.join(enginesDir(), id)}，或在引擎面板中指定路径`,
    );
  }
  return location.directory;
}

// 引擎的默认位置：工作台自管目录，找不到时也指向它，路径始终有意义。
export function engineHome(id) {
  const engine = findEngine(id);
  if (engine === null) {
    return path.join(enginesDir(), id);
  }
  const location = locateEngine(engine);
  return location?.directory ?? enginePackageDir(engine);
}

// 探活：引擎的健康接口是否在应答。
async function probeEngine(engine) {
  if (engine.port === null || engine.health === null) {
    return false;
  }
  try {
    const response = await fetch(`http://127.0.0.1:${engine.port}${engine.health}`, {
      signal: AbortSignal.timeout(2500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// 全部引擎的安装与运行状态，供界面展示。
export async function engineStates() {
  return Promise.all(ENGINES.map(async (engine) => {
    const location = locateEngine(engine);
    return {
      id: engine.id,
      label: engine.label,
      note: engine.note,
      port: engine.port,
      marker: engine.marker,
      supported: engineSupported(engine),
      compatible: engineCompatible(engine),
      vendors: engine.vendors ?? null,
      installed: location !== null,
      directory: location?.directory ?? null,
      source: location?.source ?? null,
      running: await probeEngine(engine),
      onDemand: engine.onDemand === true,
      installable: engine.install !== null,
      installLabel: engine.install?.label ?? null,
      installHint: engine.installHint ?? null,
    };
  }));
}