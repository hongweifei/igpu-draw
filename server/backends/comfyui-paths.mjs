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
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import path from "node:path";

export const LORA_LINK_NAME = "igpu-draw";

function canonical(value) {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function unquote(value) {
  const text = value.trim();
  if ((text.startsWith("'") && text.endsWith("'")) || (text.startsWith('"') && text.endsWith('"'))) {
    return text.slice(1, -1);
  }
  return text;
}

// 读取 ComfyUI 根目录下的 extra_model_paths.yaml；
// 任意 base_path 与 loras 组合指向 iGPU Draw 目录，就视为已经接好。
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

  const bases = [];
  const loras = [];
  const cleanLines = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    cleanLines.push(line);
    if (line === "") {
      continue;
    }
    const base = /^base_path\s*:\s*(.+)$/i.exec(line);
    if (base !== null) {
      bases.push(unquote(base[1]));
      continue;
    }
    const lora = /^loras\s*:\s*(.+)$/i.exec(line);
    if (lora !== null) {
      const value = unquote(lora[1]);
      if (value !== "|" && value !== ">") {
        loras.push(value);
      }
    }
  }

  const target = canonical(loraDir);
  for (const base of [null, ...bases]) {
    for (const value of loras) {
      const resolved = path.isAbsolute(value) ? value : path.resolve(base ?? home, value);
      if (canonical(resolved) === target) {
        return true;
      }
    }
  }

  const normalizedText = cleanLines.join("\n").replace(/\\/g, "/").toLowerCase();
  return normalizedText.includes(target.replace(/\\/g, "/"));
}

// 在 ComfyUI 的 loras 目录下建立指向 iGPU Draw 的目录联接；返回是否新建。
export function ensureLoraLink(home, loraDir) {
  mkdirSync(loraDir, { recursive: true });
  const linkDir = path.join(home, "models", "loras");
  mkdirSync(linkDir, { recursive: true });
  const link = path.join(linkDir, LORA_LINK_NAME);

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
    throw new Error(`ComfyUI 的 loras/${LORA_LINK_NAME} 已存在，且不指向 iGPU Draw 的 LoRA 目录`);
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