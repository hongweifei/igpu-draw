// ComfyUI 的 LoRA 目录接入。
//
// ComfyUI 的模型目录可能已经通过 extra_model_paths.yaml 指向 iGPU Draw，
// 也可能没有。没有指向时，在 ComfyUI 的 models/loras 下建立一个目录联接，
// 让运行中的 ComfyUI 直接扫描 iGPU Draw 的 loras 目录；已经存在映射时不再建立联接，
// 避免同一个 LoRA 同时以根路径和子目录路径出现。
//
// 联接名固定为 igpu-draw，ComfyUI 返回的名称会带这个前缀；
// 服务端据此还原 iGPU Draw 里的相对路径。

import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import { canonicalFsPath, expandHome, normalizeFsText } from "../core/platform.mjs";

export const LORA_LINK_NAME = "igpu-draw";

export function loraLinkName(index) {
  return index === 0 ? LORA_LINK_NAME : `${LORA_LINK_NAME}-${index}`;
}

function canonical(value) {
  return canonicalFsPath(value);
}

function managedLink(name) {
  return name === LORA_LINK_NAME || /^igpu-draw-\d+$/.test(name);
}

function unquote(value) {
  const text = value.trim();
  if ((text.startsWith("'") && text.endsWith("'")) || (text.startsWith('"') && text.endsWith('"'))) {
    return text.slice(1, -1);
  }
  return text;
}

// 读取 ComfyUI 根目录下的 extra_model_paths.yaml；
// 同一段落里的 base_path 与 loras 组合指向 iGPU Draw 目录，就视为已经接好。
export function configMapsLoraDir(home, loraDir) {
  const file = path.join(home, "extra_model_paths.yaml");
  if (!existsSync(file)) {
    return false;
  }
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return false;
  }

  // 按 YAML 段落解析，避免把不同段落的 base_path 与 loras 拼在一起误判。
  const sections = [];
  let section = null;
  const cleanLines = [];
  for (const raw of text.split(/\r?\n/)) {
    const content = raw.replace(/#.*$/, "");
    const line = content.trim();
    cleanLines.push(line);
    if (line === "") {
      continue;
    }
    if (/^[A-Za-z0-9_-]+\s*:\s*$/.test(content)) {
      section = { basePath: null, loras: [] };
      sections.push(section);
      continue;
    }
    if (section === null) {
      continue;
    }
    const entry = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(line);
    if (entry === null) {
      continue;
    }
    const key = entry[1].toLowerCase();
    const value = unquote(entry[2]);
    if (key === "base_path") {
      section.basePath = value;
    } else if (key === "loras" && value !== "|" && value !== ">") {
      section.loras.push(value);
    }
  }

  const target = canonical(loraDir);
  for (const item of sections) {
    const baseValue = item.basePath === null ? "" : expandHome(item.basePath);
    const base = item.basePath === null
      ? home
      : path.isAbsolute(baseValue)
        ? path.normalize(baseValue)
        : path.resolve(home, baseValue);
    for (const value of item.loras) {
      const expanded = expandHome(value);
      const resolved = path.isAbsolute(expanded) ? expanded : path.resolve(base, expanded);
      if (canonical(resolved) === target) {
        return true;
      }
    }
  }

  // 兜底：配置文本里直接写了目标路径（例如注释或未识别的写法）。
  const normalizedText = normalizeFsText(cleanLines.join("\n"));
  return normalizedText.includes(normalizeFsText(loraDir));
}

// 移除已经不在 LORA_DIRS 中的带序号联接，避免 ComfyUI 继续列出旧目录。
export function removeStaleLoraLinks(home, count) {
  const linkDir = path.join(home, "models", "loras");
  if (!existsSync(linkDir)) {
    return;
  }
  for (const name of readdirSync(linkDir)) {
    const match = /^igpu-draw-(\d+)$/.exec(name);
    if (match === null || Number(match[1]) < count) {
      continue;
    }
    const link = path.join(linkDir, name);
    const stats = lstatSync(link);
    if (stats.isSymbolicLink()) {
      unlinkSync(link);
    }
  }
}

// 在 ComfyUI 的 loras 目录下建立指向 iGPU Draw 的目录联接；返回是否新建。
export function ensureLoraLink(home, loraDir, linkName = LORA_LINK_NAME) {
  mkdirSync(loraDir, { recursive: true });
  const linkDir = path.join(home, "models", "loras");
  mkdirSync(linkDir, { recursive: true });
  const link = path.join(linkDir, linkName);

  let stats = null;
  try {
    stats = lstatSync(link);
  } catch {
    stats = null;
  }

  if (stats !== null) {
    let target = null;
    try {
      target = realpathSync(link);
    } catch {
      target = null;
    }
    if (target !== null && canonical(target) === canonical(loraDir)) {
      return false;
    }
    if (managedLink(linkName)) {
      if (!stats.isSymbolicLink()) {
        throw new Error(`ComfyUI 的 loras/${linkName} 不是目录联接`);
      }
      unlinkSync(link);
      stats = null;
    }
    // 失效的符号链接：目标正确时移除后重建；其他情况保留并明确报错。
    let linkTarget = null;
    try {
      linkTarget = readlinkSync(link);
    } catch {
      linkTarget = null;
    }
    if (linkTarget !== null) {
      const resolved = path.resolve(path.dirname(link), linkTarget);
      if (canonical(resolved) === canonical(loraDir)) {
        if (process.platform === "win32") {
          throw new Error(`ComfyUI 的 loras/${linkName} 已失效，请手动删除该联接后重试`);
        }
        unlinkSync(link);
        stats = null;
      }
    }
    if (stats !== null) {
      throw new Error(`ComfyUI 的 loras/${linkName} 已存在，且不指向 iGPU Draw 的 LoRA 目录`);
    }
  }

  if (process.platform === "win32") {
    const result = spawnSync("cmd.exe", ["/c", "mklink", "/J", link, loraDir], {
      windowsHide: true,
      encoding: "utf8",
    });
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || result.error?.message || "").trim();
      throw new Error(`无法自动连接 ComfyUI 的 LoRA 目录：${detail === "" ? "mklink 执行失败" : detail}`);
    }
  } else {
    symlinkSync(loraDir, link, "dir");
  }

  const target = realpathSync(link);
  if (canonical(target) !== canonical(loraDir)) {
    throw new Error("ComfyUI 的 LoRA 目录联接指向了错误的位置");
  }
  return true;
}