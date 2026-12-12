// 本地 LoRA 目录的清单与通道视图。
//
// TheNoise、ComfyUI 与 stable-diffusion.cpp 共用模型目录下的 loras 子目录，
// 直接读目录即可，不必等后端启动。VigenFlow 的 LoRA 由服务端公布，
// 清单与当前装载的模型有关。
//
// safetensors 头部的 __metadata__ 可能带有触发词，读取后随清单返回；
// 读取结果按文件大小与修改时间缓存，目录扫描不会重复解析未变动的文件。
//
// ComfyUI 没有通过 extra_model_paths.yaml 指向 iGPU Draw 时，会自动在它的
// models/loras 下建立一个指向 iGPU Draw LoRA 目录的目录联接；已有映射则不再建立，
// 避免同一个文件以两个名称出现。

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { LORA_DIR } from "../core/paths.mjs";
import { normalizeTrigger, readLoraMetadata } from "../core/safetensors.mjs";
import { availableLoras as comfyuiLoras } from "../backends/comfyui.mjs";
import { configMapsLoraDir, ensureLoraLink, LORA_LINK_NAME } from "../backends/comfyui-paths.mjs";
import { ensure as ensureVigenflow, models as vigenflowModels } from "../backends/vigenflow.mjs";
import { findEngine, locateEngine } from "../engines/registry.mjs";
import { sleep } from "../core/util.mjs";

const metadataCache = new Map();

function readSidecar(file) {
  try {
    return JSON.parse(readFileSync(`${file}.igpu-draw.json`, "utf8"));
  } catch {
    return null;
  }
}

function cachedMetadata(file, info) {
  const cached = metadataCache.get(file);
  if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
    return cached.metadata;
  }
  let metadata = { trigger: "", baseModel: "", title: "", architecture: "" };
  try {
    metadata = readLoraMetadata(file);
  } catch {
    // 非 safetensors 或文件头损坏时保留空元数据，文件仍可列出。
  }
  if (metadata.trigger === "") {
    const sidecar = readSidecar(file);
    metadata = {
      ...metadata,
      trigger: normalizeTrigger(sidecar?.trigger ?? sidecar?.trainedWords ?? ""),
      baseModel: metadata.baseModel === "" ? String(sidecar?.baseModel ?? "") : metadata.baseModel,
    };
  }
  metadataCache.set(file, { size: info.size, mtimeMs: info.mtimeMs, metadata });
  return metadata;
}

function collect(directory, prefix, entries) {
  let items;
  try {
    items = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const item of items) {
    const relative = prefix === "" ? item.name : `${prefix}/${item.name}`;
    if (item.isDirectory()) {
      collect(path.join(directory, item.name), relative, entries);
      continue;
    }
    if (!item.name.endsWith(".safetensors")) {
      continue;
    }
    const full = path.join(directory, item.name);
    const info = statSync(full);
    const metadata = cachedMetadata(full, info);
    entries.push({
      path: relative,
      name: relative.replace(/\.safetensors$/, ""),
      label: path.basename(relative, ".safetensors"),
      bytes: info.size,
      modified: info.mtimeMs,
      trigger: metadata.trigger,
      baseModel: metadata.baseModel,
      title: metadata.title,
      architecture: metadata.architecture,
      status: "ok",
    });
  }
}

// 列出 LoRA 目录里的权重文件，路径相对于该目录。
export function localLoras() {
  const entries = [];
  collect(LORA_DIR, "", entries);
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

function normalizeName(value) {
  return value.replace(/\\/g, "/").toLowerCase();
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

export async function channelLoras(channel, model) {
  if (channel === "external" || channel === "ryzenai") {
    return { items: [] };
  }
  if (channel === "npu") {
    if (model === "") {
      return { items: [] };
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
    return { items };
  }

  const local = localLoras();
  if (channel === "comfyui") {
    const items = await comfyuiItems(local);
    if (items !== null) {
      return { items };
    }
  }

  const items = local.map((item) => ({
    id: channel === "thenoise" ? item.name : item.path,
    label: item.label,
    file: item.path,
    weight: 1,
    trigger: item.trigger,
    license: "",
    status: "ok",
  }));
  return { items };
}