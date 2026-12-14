// 本地 LoRA 目录的清单与通道视图。
//
// LoRA 目录可以有多个；第一项用于导入与下载，其余目录按序号参与扫描。
// 本地清单来自统一资源索引；VigenFlow 的 LoRA 由服务端公布，清单与当前
// 装载的模型有关。通道清单按页返回，避免一次传输大量文件。
//
// ComfyUI 没有通过 extra_model_paths.yaml 指向 iGPU Draw 时，会自动在它的
// models/loras 下为每个 LoRA 目录建立带序号的联接；已有映射则不再建立。

import path from "node:path";
import { LORA_DIRS } from "../core/paths.mjs";
import { splitLoraId } from "./paths.mjs";
import { availableLoras as comfyuiLoras } from "../backends/comfyui.mjs";
import { configMapsLoraDir, ensureLoraLink, loraLinkName, removeStaleLoraLinks } from "../backends/comfyui-paths.mjs";
import { ensure as ensureVigenflow, models as vigenflowModels } from "../backends/vigenflow.mjs";
import { findEngine, locateEngine } from "../engines/registry.mjs";
import { normalizeFsText } from "../core/platform.mjs";
import { allLoraFiles, loraFilePage, loraFilesByPaths, scanLoraResources } from "../resources/index.mjs";


// 列出 LoRA 目录里的权重文件，路径相对于该目录。
export function localLoras() {
  return allLoraFiles().map((item) => ({
    path: item.path,
    name: item.path.replace(/\.safetensors$/, ""),
    label: path.basename(item.path, ".safetensors"),
    bytes: item.bytes,
    modified: item.modified,
    trigger: item.trigger,
    baseModel: item.baseModel,
    title: item.title,
    architecture: item.architecture,
    status: "ok",
  }));
}

function selectedItems(items, selected) {
  const wanted = new Set((selected ?? []).filter((item) => typeof item === "string" && item !== ""));
  if (wanted.size === 0) {
    return [];
  }
  return items.filter((item) => wanted.has(item.id));
}

function pageItems(items, { offset = 0, limit = 100, q = "", selected = [] } = {}) {
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(500, Math.max(1, Number(limit) || 100));
  const keyword = String(q ?? "").trim().toLowerCase();
  const matched = keyword === ""
    ? items
    : items.filter((item) => [item.label, item.file, item.path, item.trigger, item.name]
      .some((value) => typeof value === "string" && value.toLowerCase().includes(keyword)));
  return {
    items: matched.slice(start, start + size),
    selected: selectedItems(items, selected),
    total: matched.length,
    offset: start,
    limit: size,
    nextOffset: start + size < matched.length ? start + size : null,
  };
}

// 本地 LoRA 的通道标识：TheNoise 去掉扩展名，其余通道直接使用相对路径。
function localChannelItem(item, channel) {
  return {
    id: channel === "thenoise" ? item.path.replace(/\.safetensors$/, "") : item.path,
    label: item.label,
    file: item.path,
    weight: 1,
    trigger: item.trigger,
    baseModel: item.baseModel,
    license: "",
    status: "ok",
  };
}

function normalizeName(value) {
  return normalizeFsText(value);
}

// 把 ComfyUI 的名称还原成 iGPU Draw 标识，并合并本地 safetensors 触发词。
function remoteLoraItems(names, local) {
  const byPath = new Map(local.map((item) => [normalizeName(item.path), item]));
  const byRelative = new Map();
  const byRelativeAny = new Map();
  for (const item of local) {
    const parts = splitLoraId(item.path);
    const key = normalizeName(parts.relative);
    if (!byRelativeAny.has(key)) {
      byRelativeAny.set(key, item);
    }
    if (parts.index === 0 && !byRelative.has(key)) {
      byRelative.set(key, item);
    }
  }
  const items = new Map();

  for (const name of names) {
    const normalized = normalizeName(name);
    let linked = null;
    for (const [index] of LORA_DIRS.entries()) {
      const prefix = `${loraLinkName(index)}/`;
      if (normalized.startsWith(normalizeName(prefix))) {
        linked = { index, relative: name.slice(prefix.length) };
        break;
      }
    }
    const canonical = linked === null ? name : linked.relative;
    const localId = linked === null
      ? null
      : (linked.index === 0 ? canonical : `@${linked.index}/${canonical}`);
    const metadata = linked === null
      ? (byRelative.get(normalized) ?? byRelativeAny.get(normalized))
      : byPath.get(normalizeName(localId));
    const id = linked === null
      ? (metadata?.path ?? `comfyui:${normalized}`)
      : (metadata?.path ?? localId);
    if (items.has(id)) {
      continue;
    }
    items.set(id, {
      id,
      label: metadata?.label ?? path.basename(canonical, ".safetensors"),
      file: name,
      weight: 1,
      trigger: metadata?.trigger ?? "",
      baseModel: metadata?.baseModel ?? "",
      license: "",
      status: "ok",
    });
  }
  return [...items.values()];
}

// ComfyUI 清单：优先使用服务实际报告的文件；没有映射时自动建立目录联接。
// 每个 LoRA 目录使用独立联接名，因此不同目录里的同名文件不会互相覆盖。
async function comfyuiItems(local) {
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  const home = location?.directory ?? null;
  let names = await comfyuiLoras();

  if (home !== null) {
    removeStaleLoraLinks(home, LORA_DIRS.length);
    if (local.length > 0) {
      for (const [index, directory] of LORA_DIRS.entries()) {
        if (configMapsLoraDir(home, directory)) {
          continue;
        }
        ensureLoraLink(home, directory, loraLinkName(index));
      }
      names = await comfyuiLoras();
    }
  }

  if (names === null) {
    return null;
  }
  return remoteLoraItems(names, local);
}

export async function channelLoras(channel, model, options = {}) {
  if (channel === "online" || channel === "ryzenai") {
    return { items: [], selected: [], total: 0, nextOffset: null };
  }
  if (channel === "npu") {
    if (model === "") {
      return { items: [], selected: [], total: 0, nextOffset: null };
    }
    let models = await vigenflowModels();
    if (models === null) {
      // VigenFlow 没有在运行，拉起它之后清单就能读到；清单本身与当前装载的模型无关。
      await ensureVigenflow(model);
      models = await vigenflowModels();
    }
    const items = (models?.[model]?.loras ?? []).map((item) => ({
      ...item,
      file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
    }));
    return pageItems(items, options);
  }

  await scanLoraResources({ force: options.refresh === true });
  if (channel === "thenoise" || channel === "sd-cpp") {
    const page = loraFilePage({ offset: options.offset, limit: options.limit, q: options.q });
    const selectedPaths = (options.selected ?? [])
      .filter((id) => typeof id === "string" && id !== "")
      .map((id) => id.endsWith(".safetensors") ? id : `${id}.safetensors`);
    return {
      ...page,
      items: page.items.map((item) => localChannelItem(item, channel)),
      selected: loraFilesByPaths(selectedPaths).map((item) => localChannelItem(item, channel)),
    };
  }

  const local = localLoras();
  if (channel === "comfyui") {
    const items = await comfyuiItems(local);
    if (items !== null) {
      return pageItems(items, options);
    }
  }

  return pageItems(local.map((item) => localChannelItem(item, channel)), options);
}