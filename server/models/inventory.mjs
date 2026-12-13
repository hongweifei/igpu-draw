// 模型清单位于两类根目录：工作台模型目录与 ComfyUI 自己的 models。
//
// 预设依赖按通道解析到对应根目录；ComfyUI 预设不再拿工作台同名文件冒充
// ComfyUI 模型。清单只扫描文件系统，safetensors 元数据按文件大小与修改时间
// 缓存，面板刷新不会反复读取几 GB 权重的文件头。

import { compareByChannel, hardwareProfile } from "../core/hardware.mjs";
import { existsSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { weightsReady } from "../backends/vigenflow.mjs";
import { allPresets, channelLabel, presetLoraLimit, presetModelId, presetModelLabel, presetReferenceLimit } from "./catalog.mjs";
import { readModelMetadata } from "../core/safetensors.mjs";
import { MODEL_EXTENSIONS, findModelInRoot, modelRoots, rootById, rootForPreset, safeModelPath } from "./roots.mjs";
import { openvinoModelReady } from "./presets/openvino.mjs";
import { MODEL_SOURCES, findCachedSource, sourceForPath, sourceUrl } from "./sources.mjs";

const CATEGORY_LABELS = {
  checkpoints: "检查点",
  diffusion_models: "扩散模型",
  text_encoders: "文本编码器",
  vae: "VAE",
  upscalers: "放大模型",
  upscale_models: "放大模型",
  clip: "CLIP",
  unet: "UNet",
  controlnet: "控制模型",
  embeddings: "嵌入",
};

const metadataCache = new Map();

function formatOf(file) {
  return path.extname(file).toLowerCase();
}

function readableLabel(relative) {
  return path.basename(relative, path.extname(relative));
}

function cachedMetadata(file, info) {
  const cached = metadataCache.get(file);
  if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
    return cached.metadata;
  }
  let metadata = { title: "", architecture: "", baseModel: "" };
  if (formatOf(file) === ".safetensors") {
    try {
      metadata = readModelMetadata(file);
    } catch {
      // 文件头损坏时仍然列出文件，由使用者决定是否删除。
    }
  }
  metadataCache.set(file, { size: info.size, mtimeMs: info.mtimeMs, metadata });
  return metadata;
}

function collect(directory, prefix, entries, extra = null) {
  let items;
  try {
    items = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const item of items) {
    const relative = prefix === "" ? item.name : `${prefix}/${item.name}`;
    const full = path.join(directory, item.name);
    if (item.isDirectory()) {
      collect(full, relative, entries, extra);
      continue;
    }
    if (!item.isFile() || !MODEL_EXTENSIONS.has(formatOf(item.name))) {
      continue;
    }
    let info;
    try {
      info = statSync(full);
    } catch {
      continue;
    }
    const metadata = cachedMetadata(full, info);
    const entry = {
      path: relative,
      label: readableLabel(relative),
      bytes: info.size,
      modified: info.mtimeMs,
      format: formatOf(item.name).slice(1),
      title: metadata.title,
      architecture: metadata.architecture,
      baseModel: metadata.baseModel,
    };
    if (extra !== null) {
      entry.extra = true;
      entry.sourceDirectory = extra.directory;
    }
    entries.push(entry);
  }
}

function categoryView(items) {
  const categories = new Map();
  for (const item of items) {
    const [first] = item.path.split("/");
    const id = item.path.includes("/") ? first : "";
    const label = id === "" ? "模型目录根" : (CATEGORY_LABELS[id] ?? id);
    let category = categories.get(id);
    if (category === undefined) {
      category = { id, label, items: [] };
      categories.set(id, category);
    }
    category.items.push(item);
  }
  return [...categories.values()].sort((left, right) => left.label.localeCompare(right.label));
}

function scanRoot(root) {
  const items = [];
  if (root.available && root.id !== "openvino") {
    let top = [];
    try {
      top = readdirSync(root.directory, { withFileTypes: true });
    } catch {
      top = [];
    }
    for (const entry of top) {
      if (entry.isDirectory()) {
        if (entry.name === "loras") {
          continue;
        }
        collect(path.join(root.directory, entry.name), entry.name, items);
      } else if (entry.isFile() && MODEL_EXTENSIONS.has(formatOf(entry.name))) {
        const full = path.join(root.directory, entry.name);
        let info;
        try {
          info = statSync(full);
        } catch {
          continue;
        }
        const metadata = cachedMetadata(full, info);
        items.push({
          path: entry.name,
          label: readableLabel(entry.name),
          bytes: info.size,
          modified: info.mtimeMs,
          format: formatOf(entry.name).slice(1),
          title: metadata.title,
          architecture: metadata.architecture,
          baseModel: metadata.baseModel,
        });
      }
    }
  }

  // ComfyUI 的 extra_model_paths.yaml 可能把模型放在共享目录；这些文件同样
  // 出现在模型文件与自定义模型下拉框中，但删除操作只针对主模型目录。
  const seen = new Set(items.map((item) => item.path));
  for (const extra of root.extraPaths ?? []) {
    if (!existsSync(extra.directory) || extra.category === "loras") {
      continue;
    }
    const before = items.length;
    collect(extra.directory, extra.category, items, extra);
    for (let index = before; index < items.length; index += 1) {
      if (seen.has(items[index].path)) {
        items.splice(index, 1);
        index -= 1;
      } else {
        seen.add(items[index].path);
      }
    }
  }

  for (const item of items) {
    item.root = root.id;
  }
  return {
    id: root.id,
    label: root.label,
    directory: root.directory,
    owner: root.owner,
    available: root.available,
    primaryExists: root.primaryExists,
    extraPaths: root.extraPaths ?? [],
    count: items.length,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    categories: categoryView(items),
    items,
  };
}

function requirement(role, relative, root) {
  let present = false;
  let bytes = 0;
  let foundDirectory = root?.directory ?? "";
  let foundLabel = "";
  if (root !== null && root.available) {
    const found = findModelInRoot(root, relative);
    if (found !== null) {
      try {
        const info = statSync(found.file);
        present = info.isFile();
        bytes = present ? info.size : 0;
        foundDirectory = found.directory;
        foundLabel = found.label;
      } catch {
        present = false;
      }
    }
  }
  const source = sourceForPath(relative);
  return {
    role,
    path: relative,
    present,
    bytes,
    foundDirectory,
    foundLabel,
    root: root?.id ?? "comfyui",
    rootLabel: root?.label ?? "ComfyUI 模型",
    rootDirectory: root?.directory ?? "",
    rootAvailable: root?.available === true,
    sourceId: source?.id ?? null,
  };
}

function directoryRequirement(role, relative, root) {
  let present = false;
  let foundDirectory = root?.directory ?? "";
  let foundLabel = "";
  if (root !== null && root.available && openvinoModelReady(relative)) {
    present = true;
    foundLabel = relative;
  }
  const source = sourceForPath(relative);
  return {
    role,
    path: relative,
    present,
    bytes: 0,
    foundDirectory,
    foundLabel,
    root: root?.id ?? "openvino",
    rootLabel: root?.label ?? "OpenVINO 模型",
    rootDirectory: root?.directory ?? "",
    rootAvailable: root?.available === true,
    sourceId: source?.id ?? null,
    directory: true,
    managed: true,
  };
}

function presetRequirements(preset, roots) {
  const config = preset.config;
  const rootId = rootForPreset(preset);
  const root = roots.get(rootId) ?? null;
  if (preset.channel === "thenoise") {
    const requirements = [
      requirement("扩散模型", config.dit, root),
      requirement("文本编码器", config.textEncoder, root),
      requirement("VAE", config.vae, root),
    ];
    for (const [role, label] of [
      ["ditLow", "低噪扩散模型"],
      ["audioVae", "音频 VAE"],
      ["spatialUpscaler", "空间上采样器"],
      ["textProjection", "文本投影"],
    ]) {
      if (typeof config[role] === "string" && config[role] !== "") {
        requirements.push(requirement(label, config[role], root));
      }
    }
    return requirements;
  }
  if (preset.channel === "comfyui") {
    if (config.checkpoint !== undefined) {
      return [requirement("检查点", `checkpoints/${config.checkpoint}`, root)];
    }
    return [
      requirement("扩散模型", `diffusion_models/${config.unet}`, root),
      requirement("文本编码器", `text_encoders/${config.clip}`, root),
      requirement("VAE", `vae/${config.vae}`, root),
    ];
  }
  if (preset.channel === "sd-cpp" && config.models !== undefined) {
    return Object.entries(config.models).map(([role, file]) => requirement(role, file, root));
  }
  if (preset.channel === "openvino") {
    return [directoryRequirement("OpenVINO 模型目录", config.model, root)];
  }
  return [];
}

function presetView(preset, roots) {
  const requirements = presetRequirements(preset, roots);
  const npu = preset.channel === "npu";
  const npuModels = npu
    ? [preset.config.model, preset.config.editModel].filter((model) => typeof model === "string" && model !== "")
    : [];
  const npuReady = npu && npuModels.length > 0 && npuModels.every((model) => weightsReady(model));
  const rootId = rootForPreset(preset);
  const root = roots.get(rootId) ?? null;
  const openvino = preset.channel === "openvino";
  const installableOpenvino = openvino && typeof preset.config.catalogId === "string";
  if (installableOpenvino) {
    for (const item of requirements) {
      if (item.root === "openvino") {
        item.rootAvailable = true;
      }
    }
  }
  const ready = npu ? npuReady : requirements.length > 0 && requirements.every((item) => item.present);
  return {
    id: preset.id,
    label: preset.label,
    modelId: presetModelId(preset),
    modelLabel: presetModelLabel(preset),
    variant: preset.variant ?? null,
    channel: preset.channel,
    channelLabel: channelLabel(preset.channel),
    root: rootId,
    rootLabel: npu ? "VigenFlow 权重" : root?.label ?? (rootId === "comfyui" ? "ComfyUI 模型" : rootId === "openvino" ? "OpenVINO 模型" : "工作台模型"),
    rootDirectory: npu ? "" : root?.directory ?? "",
    rootAvailable: npu || installableOpenvino ? true : root?.available === true,
    custom: preset.custom === true,
    steps: preset.steps,
    width: preset.width,
    height: preset.height,
    sizeMultiple: preset.sizeMultiple,
    minSize: preset.minSize ?? null,
    maxSize: preset.maxSize ?? null,
    referenceLimit: presetReferenceLimit(preset),
    loraLimit: presetLoraLimit(preset),
    note: npu
      ? npuReady
        ? "VigenFlow 权重已准备。"
        : "VigenFlow 权重尚未准备，在引擎面板准备后再装载。"
      : openvino
        ? preset.note
        : preset.channel === "comfyui"
          ? root === null || !root.available
            ? "没有找到 ComfyUI 模型目录；先安装或配置 ComfyUI。"
            : `检查 ComfyUI 主模型目录与额外搜索路径：${root.directory}`
          : "",
    openvino: openvino
      ? {
          catalogId: preset.config.catalogId ?? null,
          repo: preset.config.repo ?? "",
          bytes: Number(preset.config.bytes) || 0,
          precision: preset.config.precision ?? "",
          mode: preset.config.mode ?? "download",
          weightFormat: preset.config.weightFormat ?? "",
          convertTask: preset.config.convertTask ?? "stable-diffusion",
          task: preset.config.kind === "inpaint" ? "inpainting" : "text-to-image",
          installable: typeof preset.config.catalogId === "string" && preset.config.catalogId !== "",
        }
      : null,
    npu,
    weightsReady: npuReady,
    requirements,
    ready,
  };
}

export function modelView() {
  const roots = modelRoots();
  const scans = roots.map(scanRoot);
  const scanById = new Map(scans.map((scan) => [scan.id, scan]));
  const hardware = hardwareProfile();
  const presets = allPresets()
    .filter((preset) => preset.channel !== "external" && preset.onDemand !== true)
    .sort((left, right) => compareByChannel(left, right, hardware))
    .map((preset) => presetView(preset, new Map(roots.map((root) => [root.id, root]))));

  const usage = new Map();
  for (const preset of presets) {
    for (const item of preset.requirements) {
      const key = `${item.root}:${item.path}`;
      const labels = usage.get(key) ?? [];
      labels.push(preset.label);
      usage.set(key, labels);
    }
  }
  for (const scan of scans) {
    for (const item of scan.items) {
      item.usedBy = usage.get(`${scan.id}:${item.path}`) ?? [];
    }
  }

  const sources = MODEL_SOURCES.map((source) => ({
    id: source.id,
    label: source.label,
    path: source.path,
    bytes: source.bytes,
    sha256: source.sha256,
    installedByRoot: Object.fromEntries(
      scans.map((scan) => [scan.id, findModelInRoot(scan, source.path) !== null]),
    ),
    cacheAvailable: findCachedSource(source) !== null,
    url: sourceUrl(source),
  }));

  return {
    roots: scans.map(({ items, ...scan }) => scan),
    presets,
    sources,
  };
}

export async function deleteModel(rootId, relative) {
  const root = rootById(typeof rootId === "string" && rootId !== "" ? rootId : "workbench");
  const { target, relative: normalized } = safeModelPath(root, relative);
  let info;
  try {
    info = statSync(target);
  } catch {
    throw new Error(`模型文件不存在：${normalized}`);
  }
  if (!info.isFile()) {
    throw new Error(`不是模型文件：${normalized}`);
  }
  try {
    await rm(target);
  } catch (error) {
    throw new Error(`删除模型失败：${error.message}。如果模型正在使用，请先卸载。`);
  }
  metadataCache.delete(target);
  return { root: root.id, path: normalized };
}
