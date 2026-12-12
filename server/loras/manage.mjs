// LoRA 管理：本地文件清单、VigenFlow 清单视图与删除清理。
//
// 删除本地 LoRA 前，先把所有 VigenFlow 模型清单里指向该文件的条目移除，
// 避免留下指向不存在文件的无效注册。VigenFlow 没有运行时只展示本地清单，
// 管理接口不会为了刷新页面而拉起引擎。

import { readFileSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { allPresets } from "../models/catalog.mjs";
import { LORA_DIR } from "../core/paths.mjs";
import { unregisterLora } from "../backends/vigenflow-loras.mjs";
import { models as vigenflowModels } from "../backends/vigenflow.mjs";
import { localLoras } from "./index.mjs";

const SIDECAR_SUFFIX = ".igpu-draw.json";

function safeLoraPath(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("缺少 LoRA 路径");
  }
  const normalized = value.trim().replace(/\\/g, "/");
  if (path.isAbsolute(normalized) || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error("LoRA 路径必须位于 LoRA 目录内");
  }
  if (!normalized.toLowerCase().endsWith(".safetensors")) {
    throw new Error("只管理 safetensors 格式的 LoRA");
  }
  const target = path.resolve(LORA_DIR, normalized);
  const relative = path.relative(LORA_DIR, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("LoRA 路径必须位于 LoRA 目录内");
  }
  return { relative: normalized, target };
}

function readSidecar(target) {
  try {
    return JSON.parse(readFileSync(`${target}${SIDECAR_SUFFIX}`, "utf8"));
  } catch {
    return null;
  }
}

function vigenflowModelIds() {
  const ids = [];
  for (const preset of allPresets()) {
    if (preset.channel !== "npu") {
      continue;
    }
    for (const id of [preset.config.model, preset.config.editModel]) {
      if (typeof id === "string" && id !== "" && !ids.includes(id)) {
        ids.push(id);
      }
    }
  }
  return ids;
}

async function vigenflowView() {
  const models = await vigenflowModels();
  if (models === null) {
    return { running: false, items: [] };
  }
  const items = [];
  for (const model of vigenflowModelIds()) {
    for (const item of models[model]?.loras ?? []) {
      const file = typeof item.file === "string" ? item.file : "";
      const label = typeof item.label === "string" ? item.label : "";
      items.push({
        model,
        name: label === "" ? path.basename(file, ".safetensors") : label,
        file,
        trigger: typeof item.trigger === "string" ? item.trigger : "",
        status: typeof item.status === "string" ? item.status : "",
        scale: typeof item.weight === "number" ? item.weight : null,
        enabled: item.enabled === true,
      });
    }
  }
  return { running: true, items };
}

export async function loraManagerView() {
  const items = localLoras().map((item) => {
    const target = path.join(LORA_DIR, item.path);
    const sidecar = readSidecar(target);
    return {
      ...item,
      source: typeof sidecar?.source === "string" ? sidecar.source : "",
      pageUrl:
        typeof sidecar?.versionPageUrl === "string"
          ? sidecar.versionPageUrl
          : (typeof sidecar?.pageUrl === "string" ? sidecar.pageUrl : ""),
      license: typeof sidecar?.licenseText === "string" ? sidecar.licenseText : "",
      vigenflowModels: Array.isArray(sidecar?.vigenflowModels)
        ? sidecar.vigenflowModels.filter((model) => typeof model === "string")
        : [],
      sidecar: sidecar !== null,
    };
  });
  return {
    directory: LORA_DIR,
    count: items.length,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    items,
    vigenflow: await vigenflowView(),
  };
}

export async function deleteLora(relative) {
  const { target, relative: normalized } = safeLoraPath(relative);
  let info;
  try {
    info = statSync(target);
  } catch {
    throw new Error(`LoRA 文件不存在：${normalized}`);
  }
  if (!info.isFile()) {
    throw new Error(`不是 LoRA 文件：${normalized}`);
  }

  for (const model of vigenflowModelIds()) {
    try {
      await unregisterLora({ model, file: target });
    } catch (error) {
      throw new Error(`清理 VigenFlow 清单失败：${error.message}`);
    }
  }

  try {
    await rm(target);
    await rm(`${target}${SIDECAR_SUFFIX}`, { force: true });
  } catch (error) {
    throw new Error(`删除 LoRA 失败：${error.message}。如果正在使用，请先切换模型或停止引擎。`);
  }
  return { path: normalized };
}

export function loraFileExists(relative) {
  const { target } = safeLoraPath(relative);
  return existsSync(target);
}