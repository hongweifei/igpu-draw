// 远程预设合成：把缓存中的节点本地预设包装成协调者目录里的节点运行方式。
//
// 远程预设保留节点原本的推理通道与能力字段，节点身份由 nodeId/nodeLocal
// 与 remote 元数据表达，不再引入单独的远程通道。节点离线时仍保留上次缓存
// 以展示模型，但 online 为 false，就绪状态会把它从可用选择器与网关隐藏。

import { channelLabel } from "../models/channels.mjs";
import { canUseNode } from "./grants.mjs";
import { nodeCatalogEntries } from "./catalog-cache.mjs";
import { MAX_NODE_FORWARD_DEPTH } from "./forward-depth.mjs";

function cachedCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function presetView(source, node, online, forwardDepth) {
  const referenceLimit = cachedCount(source.referenceLimit);
  const referenceTokenLimit = cachedCount(source.referenceTokenLimit);
  const loraLimit = cachedCount(source.loraLimit);
  const variant = `${source.variant ?? source.channelLabel ?? channelLabel(source.channel)} · ${node.name}`;
  const remote = {
    nodeId: node.id,
    nodeName: node.name,
    online,
    presetId: source.id,
    channel: source.channel,
    channelLabel: source.channelLabel ?? channelLabel(source.channel),
    label: source.label ?? source.id,
    mask: source.mask === true,
    referenceLimit,
    referenceTokenLimit,
    loraLimit,
    variant,
    modelId: source.modelId ?? null,
    forwardDepth,
  };
  const note = typeof source.note === "string" && source.note !== ""
    ? `${source.note} · 远程节点：${node.name}`
    : `远程节点：${node.name}`;
  return {
    id: `node:${node.id}:${source.id}`,
    nodeId: node.id,
    nodeName: node.name,
    nodeLocal: false,
    local: false,
    nodePresetId: source.id,
    forwardDepth,
    label: `${source.label ?? source.id}（${node.name}）`,
    note,
    recipe: typeof source.recipe === "string" && source.recipe !== "" ? source.recipe : source.id,
    family: source.family ?? null,
    modelId: source.modelId ?? `preset:${source.id}`,
    modelLabel: source.modelLabel ?? source.family ?? source.label ?? source.id,
    variant,
    promptStyle: source.promptStyle ?? "natural",
    sampler: typeof source.sampler === "string" ? source.sampler : "",
    scheduler: typeof source.scheduler === "string" ? source.scheduler : "",
    samplerEditable: source.samplerEditable === true,
    schedulerEditable: source.schedulerEditable === true,
    steps: Number(source.steps) || 1,
    cfgScale: Number.isFinite(Number(source.cfgScale)) ? Number(source.cfgScale) : 1,
    width: Number(source.width) || 1024,
    height: Number(source.height) || 1024,
    sizeMultiple: Number(source.sizeMultiple) || 1,
    minSize: source.minSize ?? null,
    maxSize: source.maxSize ?? null,
    stepsOptions: Array.isArray(source.stepsOptions) ? source.stepsOptions : undefined,
    sizes: Array.isArray(source.sizes) ? source.sizes : undefined,
    fixedSize: source.fixedSize === true,
    onDemand: true,
    channel: source.channel,
    channelLabel: source.channelLabel ?? channelLabel(source.channel),
    referenceLimit,
    referenceTokenLimit,
    requiresReference: source.requiresReference === true,
    promptRequired: source.promptRequired !== false,
    upscale: source.upscale === true,
    mask: source.mask === true,
    loraLimit,
    custom: source.custom === true,
    fixedBatch: source.fixedBatch === true,
    siteBaseModels: source.siteBaseModels ?? [],
    npu: source.npu ?? null,
    config: {},
    remote,
  };
}

export function remotePresets() {
  const presets = [];
  const seen = new Set();
  for (const { node, entry } of nodeCatalogEntries()) {
    if (node.enabled !== true || !canUseNode(node.id)) {
      continue;
    }
    const info = entry?.info ?? null;
    if (info === null || !Array.isArray(info.presets)) {
      continue;
    }
    const online = entry?.online === true;
    for (const source of info.presets) {
      if (source === null || typeof source !== "object") {
        continue;
      }
      if (typeof source.id !== "string" || source.id === "") {
        continue;
      }
      if (source.channel === "online" || source.channel === "remote") {
        continue;
      }
      if (typeof source.channel !== "string" || source.channel === "") {
        continue;
      }
      const sourceDepth = Number.isInteger(source.forwardDepth) && source.forwardDepth > 0
        ? source.forwardDepth
        : 0;
      const forwardDepth = sourceDepth + 1;
      if (forwardDepth > MAX_NODE_FORWARD_DEPTH) {
        continue;
      }
      const id = `node:${node.id}:${source.id}`;
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);
      presets.push(presetView(source, node, online, forwardDepth));
    }
  }
  return presets;
}
