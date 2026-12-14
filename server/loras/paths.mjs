// LoRA 目录标识：第一项沿用相对路径，额外目录使用 @<序号>/ 前缀。
//
// 资源索引保存的是逻辑标识；实际文件通过目录序号还原。前缀只用于跨目录
// 消歧，路径校验仍由调用方在对应目录内完成。

import path from "node:path";
import { LORA_DIR, LORA_DIRS } from "../core/paths.mjs";

const EXTRA_PREFIX = /^@(\d+)\/(.+)$/;

export function loraDirectory(index) {
  return LORA_DIRS[index] ?? LORA_DIR;
}

export function loraId(index, relative) {
  return index === 0 ? relative : `@${index}/${relative}`;
}

export function splitLoraId(value) {
  const text = typeof value === "string" ? value.trim().replace(/\\/g, "/") : "";
  const match = EXTRA_PREFIX.exec(text);
  if (match !== null) {
    return { index: Number(match[1]), relative: match[2] };
  }
  return { index: 0, relative: text };
}

export function loraTargetPath(value) {
  const { index, relative } = splitLoraId(value);
  return path.resolve(loraDirectory(index), relative);
}

export function loraSpecifier(value) {
  const { index, relative } = splitLoraId(value);
  return `${index}/${relative.replace(/\.safetensors$/i, "")}`;
}
