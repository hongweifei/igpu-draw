// 预设感知的 LoRA 查询：按预设的节点身份选择本机或远程节点获取清单。

import { HttpError } from "../core/http.mjs";
import { findPreset } from "../models/catalog.mjs";
import { ensureActiveNodePreset } from "./active.mjs";
import { nodeProvider } from "./providers.mjs";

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
