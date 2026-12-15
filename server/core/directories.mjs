// 模型与 LoRA 目录的机器级设置：界面保存后立即替换运行时路径。
//
// 内置默认目录来自项目布局或分发包目录；一旦在设置中心保存过，保存值优先。
// 恢复默认会删除保存值并重新使用内置默认目录。

import path from "node:path";
import {
  DEFAULT_LORA_DIRS,
  DEFAULT_MODEL_DIRS,
  LORA_DIRS,
  MODEL_DIRS,
  setLoraDirectories,
  setModelDirectories,
} from "./paths.mjs";
import { expandHome } from "./platform.mjs";
import { deleteMachineSetting, readMachineSetting, writeMachineSetting } from "./machine-settings.mjs";

const SETTING_KEY = "directories";
const MAX_DIRECTORIES = 64;

function normalizeList(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`${label}需要是路径数组`);
  }
  if (value.length === 0 || value.length > MAX_DIRECTORIES) {
    throw new Error(`${label}需要包含 1 到 ${MAX_DIRECTORIES} 项目录`);
  }
  const directories = [];
  for (const item of value) {
    const text = typeof item === "string" ? item.trim() : "";
    if (text === "" || text.includes("\u0000")) {
      throw new Error(`${label}包含空路径`);
    }
    const directory = path.resolve(expandHome(text));
    if (!directories.includes(directory)) {
      directories.push(directory);
    }
  }
  if (directories.length === 0) {
    throw new Error(`${label}需要至少一个目录`);
  }
  return directories;
}

function normalize(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("目录设置格式不正确");
  }
  return {
    models: normalizeList(value.models, "模型目录"),
    loras: normalizeList(value.loras, "LoRA 目录"),
  };
}

function apply(value) {
  setModelDirectories(value.models);
  setLoraDirectories(value.loras);
}

function savedValue() {
  return readMachineSetting(SETTING_KEY, null);
}

export function directoriesView() {
  return {
    models: [...MODEL_DIRS],
    loras: [...LORA_DIRS],
    defaults: {
      models: [...DEFAULT_MODEL_DIRS],
      loras: [...DEFAULT_LORA_DIRS],
    },
    customized: savedValue() !== null,
  };
}

export function loadDirectorySettings() {
  const saved = savedValue();
  if (saved === null) {
    return;
  }
  apply(normalize(saved));
}

export function saveDirectorySettings(body) {
  const value = normalize(body);
  writeMachineSetting(SETTING_KEY, value);
  apply(value);
  return directoriesView();
}

export function resetDirectorySettings() {
  deleteMachineSetting(SETTING_KEY);
  apply({ models: DEFAULT_MODEL_DIRS, loras: DEFAULT_LORA_DIRS });
  return directoriesView();
}
