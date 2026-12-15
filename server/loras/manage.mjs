// LoRA 管理：本地文件清单、VigenFlow 清单视图与删除清理。
//
// 删除本地 LoRA 前，先把所有 VigenFlow 模型清单里指向该文件的条目移除，
// 避免留下指向不存在文件的无效注册。VigenFlow 没有运行时只展示本地清单，
// 管理接口不会为了刷新页面而拉起引擎。

import { statSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { allPresets } from "../models/catalog.mjs";
import { LORA_DIR, LORA_DIRS } from "../core/paths.mjs";
import { loraId, loraTargetPath, splitLoraId } from "./paths.mjs";
import { platformLabel, PLATFORM } from "../core/platform.mjs";
import { unregisterLora } from "../backends/vigenflow-loras.mjs";
import { models as vigenflowModels } from "../backends/vigenflow.mjs";
import { deleteLoraMetadata, readLoraMetadata } from "./metadata.mjs";
import { deleteResourceFile, loraFilePage, loraStats, scanLoraResources } from "../resources/index.mjs";

export function safeLoraPath(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("缺少 LoRA 路径");
  }
  const text = value.trim().replace(/\\/g, "/");
  if (text.includes("\u0000")) {
    throw new Error("LoRA 路径包含非法字符");
  }
  const parts = splitLoraId(text);
  if (parts.index < 0 || parts.index >= LORA_DIRS.length || parts.relative === "") {
    throw new Error("LoRA 目录标识无效");
  }
  if (
    path.isAbsolute(parts.relative)
    || parts.relative.startsWith("../")
    || parts.relative.includes("/../")
  ) {
    throw new Error("LoRA 路径必须位于 LoRA 目录内");
  }
  if (!parts.relative.toLowerCase().endsWith(".safetensors")) {
    throw new Error("只管理 safetensors 格式的 LoRA");
  }
  const directory = LORA_DIRS[parts.index];
  const target = path.resolve(directory, parts.relative);
  const relative = path.relative(directory, target);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("LoRA 路径必须位于 LoRA 目录内");
  }
  return {
    relative: loraId(parts.index, parts.relative),
    target,
    directory,
    index: parts.index,
  };
}

function vigenflowModelIds() {
  const ids = [];
  for (const preset of allPresets()) {
    if (preset.nodeId !== "local" || preset.channel !== "npu") {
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

export async function loraManagerView({ offset = 0, limit = 100, q = "", refresh = false } = {}) {
  await scanLoraResources({ force: refresh === true });
  const page = loraFilePage({ offset, limit, q });
  const items = page.items.map((item) => {
    const target = loraTargetPath(item.path);
    const metadata = readLoraMetadata(target);
    return {
      ...item,
      source: typeof metadata?.source === "string" ? metadata.source : "",
      pageUrl:
        typeof metadata?.versionPageUrl === "string"
          ? metadata.versionPageUrl
          : (typeof metadata?.pageUrl === "string" ? metadata.pageUrl : ""),
      license: typeof metadata?.licenseText === "string" ? metadata.licenseText : "",
      vigenflowModels: Array.isArray(metadata?.vigenflowModels)
        ? metadata.vigenflowModels.filter((model) => typeof model === "string")
        : [],
    };
  });
  const stats = loraStats();
  return {
    platform: PLATFORM,
    platformLabel: platformLabel(),
    directory: LORA_DIR,
    directories: LORA_DIRS,
    count: stats.count,
    totalBytes: stats.totalBytes,
    items,
    offset: page.offset,
    nextOffset: page.nextOffset,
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
    deleteLoraMetadata(target);
    deleteResourceFile("loras", normalized);
  } catch (error) {
    throw new Error(`删除 LoRA 失败：${error.message}。如果正在使用，请先切换模型或停止引擎。`);
  }
  return { path: normalized };
}
