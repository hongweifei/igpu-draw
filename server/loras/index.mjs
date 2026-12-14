// 本地 LoRA 目录的清单与通道视图。
//
// TheNoise、ComfyUI 与 stable-diffusion.cpp 共用模型目录下的 loras 子目录。
// 本地清单来自统一资源索引；VigenFlow 的 LoRA 由服务端公布，清单与当前
// 装载的模型有关。通道清单按页返回，避免一次传输大量文件。
//
// ComfyUI 没有通过 extra_model_paths.yaml 指向 iGPU Draw 时，会自动在它的
// models/loras 下建立一个指向 iGPU Draw LoRA 目录的目录联接；已有映射则不再建立，
// 避免同一个文件以两个名称出现。

import path from "node:path";
import { LORA_DIR } from "../core/paths.mjs";
import { availableLoras as comfyuiLoras } from "../backends/comfyui.mjs";
import { configMapsLoraDir, ensureLoraLink, LORA_LINK_NAME } from "../backends/comfyui-paths.mjs";
import { ensure as ensureVigenflow, models as vigenflowModels } from "../backends/vigenflow.mjs";
import { findEngine, locateEngine } from "../engines/registry.mjs";
import { sleep } from "../core/util.mjs";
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

// ComfyUI 返回的名称里，已经可以看到 iGPU Draw 文件的两种形式：
// 配置映射后的根路径，或目录联接下的 igpu-draw/ 前缀。
function localPresence(local, names) {
  const set = new Set(names.map(normalizeName));
  const prefix = `${LORA_LINK_NAME}/`;
  let root = false;
  let linked = false;
  for (const item of local) {
    const file = normalizeName(item.path);
    if (set.has(file)) {
      root = true;
    }
    if (set.has(prefix + file)) {
      linked = true;
    }
  }
  return { root, linked };
}

// 把 ComfyUI 的名称还原成 iGPU Draw 标识，并合并本地 safetensors 触发词。
function remoteLoraItems(names, local) {
  const byPath = new Map(local.map((item) => [normalizeName(item.path), item]));
  const prefix = `${LORA_LINK_NAME}/`;
  const items = new Map();

  for (const name of names) {
    const normalized = normalizeName(name);
    const linked = normalized.startsWith(prefix);
    const canonical = linked ? name.slice(LORA_LINK_NAME.length + 1) : name;
    const metadata = byPath.get(normalizeName(canonical));
    const id = metadata?.path ?? (linked ? canonical : `comfyui:${normalized}`);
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
async function comfyuiItems(local) {
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  const home = location?.directory ?? null;
  const mapped = home !== null && configMapsLoraDir(home, LORA_DIR);
  let names = await comfyuiLoras();

  if (home !== null && !mapped && local.length > 0) {
    if (names === null) {
      ensureLoraLink(home, LORA_DIR);
    } else {
      const presence = localPresence(local, names);
      if (!presence.root && !presence.linked) {
        ensureLoraLink(home, LORA_DIR);
        for (let attempt = 0; attempt < 3; attempt += 1) {
          await sleep(150);
          const next = await comfyuiLoras();
          if (next === null) {
            break;
          }
          names = next;
          if (localPresence(local, names).linked) {
            break;
          }
        }
      }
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