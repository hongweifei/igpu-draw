// 引擎运行时的平台差异。
//
// Windows 与 Linux 的发行包布局不同：可执行文件是否带 .exe、Python 与
// site-packages 放在哪一层、启动入口是批处理还是可执行文件。这些差异集中
// 在这里声明，注册表、安装器与各后端只引用本模块，不再各自判断 process.platform。

import { readdirSync } from "node:fs";
import path from "node:path";

export const PLATFORM = process.platform;
export const IS_WINDOWS = PLATFORM === "win32";

const PLATFORM_LABELS = {
  win32: "Windows",
  linux: "Linux",
  darwin: "macOS",
};

export function platformLabel(platform = PLATFORM) {
  return PLATFORM_LABELS[platform] ?? platform;
}

// 按平台声明一个值，例如 platformValue({ win32: "python.exe", linux: "bin/thenoise" })。
export function platformValue(values) {
  return values[PLATFORM] ?? values.default ?? Object.values(values)[0];
}

// 发行版里的可执行文件：Windows 带 .exe，其余平台不带。
export function executableName(base) {
  return IS_WINDOWS ? `${base}.exe` : base;
}

export function archiveKind(name) {
  const value = String(name ?? "").toLowerCase().split(/[?#]/, 1)[0];
  if (value.endsWith(".zip")) {
    return "zip";
  }
  if (value.endsWith(".tar.gz") || value.endsWith(".tgz")) {
    return "tar.gz";
  }
  return null;
}

// 虚拟环境的固定布局：Windows 是 Scripts/python.exe + Lib/site-packages，
// Linux 是 bin/python + lib/pythonX.Y/site-packages。
export function venvLayout(root) {
  if (IS_WINDOWS) {
    return {
      bin: path.join(root, "Scripts"),
      python: path.join(root, "Scripts", "python.exe"),
      sitePackages: path.join(root, "Lib", "site-packages"),
    };
  }
  return {
    bin: path.join(root, "bin"),
    python: path.join(root, "bin", "python"),
    sitePackages: pythonSitePackages(path.join(root, "lib")),
  };
}

// python-build-standalone 便携包（TheNoise）：Windows 把 python.exe 与 Lib
// 放在根目录，Linux 用 bin/python3.x 与 lib/python3.x/site-packages。
export function portablePythonLayout(root) {
  if (IS_WINDOWS) {
    return {
      python: path.join(root, "python.exe"),
      bin: root,
      sitePackages: path.join(root, "Lib", "site-packages"),
    };
  }
  let python = null;
  try {
    const entry = newestPython(readdirSync(path.join(root, "bin"), { withFileTypes: true })
      .filter((item) => item.isFile() || item.isSymbolicLink())
      .map((item) => item.name)
      .filter((name) => /^python3(?:\.\d+)?$/.test(name)));
    if (entry !== null) {
      python = path.join(root, "bin", entry);
    }
  } catch {
    python = null;
  }
  return {
    python: python ?? path.join(root, "bin", "python3"),
    bin: path.join(root, "bin"),
    sitePackages: pythonSitePackages(path.join(root, "lib")),
  };
}

// 便携包（TheNoise）的启动器：Windows 直接运行包内 python.exe，
// Linux 使用自带启动脚本，由它设置 ROCm/CUDA 运行库环境。
export function portableLauncher(root) {
  return IS_WINDOWS ? path.join(root, "python.exe") : path.join(root, "bin", "thenoise");
}

// 在 lib 下寻找 pythonX.Y/site-packages；没有可用的版本目录时给出常规位置。
function pythonSitePackages(libRoot) {
  try {
    const entry = newestPython(readdirSync(libRoot, { withFileTypes: true })
      .filter((item) => item.isDirectory() && /^python\d+\.\d+$/.test(item.name))
      .map((item) => item.name));
    if (entry !== null) {
      return path.join(libRoot, entry, "site-packages");
    }
  } catch {
    // 目录还不存在时返回默认布局。
  }
  return path.join(libRoot, "python3", "site-packages");
}

// 按数值选择最新的 Python 目录，避免 python3.9 排在 python3.14 后面。
function newestPython(names) {
  const version = (name) => {
    const match = /python(\d+)(?:\.(\d+))?/.exec(name);
    return match === null ? [0, 0] : [Number(match[1]), Number(match[2] ?? 0)];
  };
  let newest = null;
  for (const name of names) {
    if (newest === null) {
      newest = name;
      continue;
    }
    const [major, minor] = version(name);
    const [bestMajor, bestMinor] = version(newest);
    if (major > bestMajor || (major === bestMajor && minor > bestMinor)) {
      newest = name;
    }
  }
  return newest;
}

