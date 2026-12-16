// 预设感知的 LoRA 查询：按预设的节点身份选择本机或远程节点获取清单。

import { HttpError } from "../core/http.mjs";
import { channelLoras } from "../loras/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { activeNodeId, ensureActiveNodePreset } from "./active.mjs";
import { fetchNodeChannelLoras } from "./client.mjs";
import { nodeProvider } from "./providers.mjs";
import { requireEnabledNode } from "./registry.mjs";

const EMPTY_PAGE = { items: [], selected: [], total: 0, nextOffset: null };

export async function presetChannelLoras(presetId, options = {}) {
  if (typeof presetId !== "string" || presetId.trim() === "") {
    throw new HttpError(400, "缺少预设标识");
  }
  let preset;
  try {
    preset = findPreset(presetId.trim());
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  ensureActiveNodePreset(preset);
  if (preset.channel === "online") {
    return { ...EMPTY_PAGE };
  }
  const provider = nodeProvider(preset.nodeId ?? "local");
  return provider.loras(preset, options, { model: options.model ?? "" });
}

// 无预设的 LoRA 清单属于当前节点的通道资源。
export async function channelLorasForActiveNode(channel, model, options = {}) {
  const active = activeNodeId();
  if (active === "local") {
    return channelLoras(channel, model, options);
  }
  const node = requireEnabledNode(active);
  return fetchNodeChannelLoras(node, { channel, model, options });
}
