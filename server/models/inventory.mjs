// 模型清单位于两类根目录：工作台模型目录与 ComfyUI 自己的 models。
//
// 预设依赖按通道解析到对应根目录；ComfyUI 预设不再拿工作台同名文件冒充
// ComfyUI 模型。文件清单来自统一资源索引，按根目录统计，文件内容分页读取。

import { compareByChannel, hardwareProfile } from "../core/hardware.mjs";
import { existsSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { openPath, platformLabel, PLATFORM } from "../core/platform.mjs";
import { findEngine, engineSupported } from "../engines/registry.mjs";
import { weightsReady } from "../backends/vigenflow.mjs";
import { allPresets, presetLoraLimit, presetReferenceLimit, resolutionOptions } from "./catalog.mjs";
import { channelEngineId, channelLabel, presetModelId, presetModelLabel } from "./channels.mjs";
import { findModelInRoot, modelRoots, rootById, rootForPreset, safeModelPath } from "./roots.mjs";
import { presetRequirements } from "./requirements.mjs";
import {
  deleteResourceFile,
  modelFilePage,
  modelRootStats,
  scanModelResources,
} from "../resources/index.mjs";
import { MODEL_SOURCES, findCachedSource, sourceUrl } from "./sources.mjs";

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
  const ready = npu
    ? npuReady
    : preset.config.workflowOnly === true
      ? true
      : requirements.length > 0 && requirements.every((item) => item.present);
  const engineId = channelEngineId(preset.channel);
  const engine = engineId === null ? null : findEngine(engineId);
  const platformSupported = engine === null || engineSupported(engine);
  return {
    id: preset.id,
    label: preset.label,
    modelId: presetModelId(preset),
    modelLabel: presetModelLabel(preset),
    variant: preset.variant ?? null,
    channel: preset.channel,
    channelLabel: channelLabel(preset.channel),
    platformSupported,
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
    sizeOptions: resolutionOptions(preset),
    fixedSize: preset.fixedSize === true,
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

export async function modelView({ refresh = false } = {}) {
  await scanModelResources({ force: refresh });
  const roots = modelRoots();
  const scans = modelRootStats(roots);
  const hardware = hardwareProfile();
  const presets = allPresets()
    .filter((preset) => preset.nodeId === "local" && preset.channel !== "online" && preset.onDemand !== true)
    .sort((left, right) => compareByChannel(left, right, hardware))
    .map((preset) => presetView(preset, new Map(roots.map((root) => [root.id, root]))));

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
    platform: PLATFORM,
    platformLabel: platformLabel(),
    roots: scans.map((scan) => ({
      ...scan,
      categories: scan.categories.map((category) => ({
        ...category,
        label: category.id === "" ? "模型目录根" : (CATEGORY_LABELS[category.id] ?? category.id),
      })),
    })),
    presets,
    sources,
  };
}

export async function modelFilesView({ rootId, offset = 0, limit = 100, q = "", category = "", usage = true }) {
  await scanModelResources();
  const root = rootById(rootId);
  const page = modelFilePage({ rootId: root.id, offset, limit, q, category });
  let usageMap = null;
  if (usage) {
    const roots = modelRoots();
    const rootsById = new Map(roots.map((item) => [item.id, item]));
    usageMap = new Map();
    for (const preset of allPresets()) {
      if (preset.nodeId !== "local") {
        continue;
      }
      for (const item of presetRequirements(preset, rootsById)) {
        const key = `${item.root}:${item.path}`;
        const labels = usageMap.get(key) ?? [];
        labels.push(preset.label);
        usageMap.set(key, labels);
      }
    }
  }
  return {
    ...page,
    items: page.items.map((item) => ({
      ...item,
      categoryLabel: item.category === "" ? "模型目录根" : (CATEGORY_LABELS[item.category] ?? item.category),
      usedBy: usageMap === null ? [] : (usageMap.get(`${root.id}:${item.path}`) ?? []),
    })),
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
  deleteResourceFile(root.id, normalized);
  return { root: root.id, path: normalized };
}

// 在系统文件管理器中打开模型根目录；额外路径由界面单独展示。
export async function openModelRoot(rootId) {
  const root = rootById(typeof rootId === "string" && rootId !== "" ? rootId : "workbench");
  const extra = (root.extraPaths ?? []).find((item) => existsSync(item.directory));
  const directory = [root.directory, ...(root.directories ?? [])]
    .find((item) => existsSync(item)) ?? extra?.directory;
  if (directory === undefined) {
    throw new Error(`模型目录不存在：${root.directory}`);
  }
  const result = await openPath(directory);
  if (!result.opened) {
    throw new Error(`无法用 ${result.command} 打开 ${result.path}：${result.error ?? "系统文件管理器不可用"}；请手动打开该路径`);
  }
  return { root: root.id, directory: result.path };
}
