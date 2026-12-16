// 助手内容库操作：批量更新标记、确认后删除，以及对已有结果作参考图/复用/重绘/放大。

import { getJson, postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { availablePresets, currentPreset, state } from "../../core/store.js";
import { selectModelPreset } from "../../generation/catalog/model-select.js";
import { syncUi } from "../../generation/catalog/sync.js";
import { replayResult } from "../../results/actions.js";
import { addLibraryReferences } from "./references.js";

const UPDATE_VERBS = {
  favorite: "收藏",
  unfavorite: "取消收藏",
  private: "移入私密空间",
  public: "移出私密空间",
};

const PURPOSE_LABELS = {
  reference: "作参考图",
  replay: "复用参数",
  regenerate: "重新生成",
  upscale: "放大",
};

function cleanIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("需要提供非空的结果 id 列表");
  }
  if (value.length > 50) {
    throw new Error("一次最多操作 50 个结果");
  }
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== "string" || item.trim() === "") {
      throw new Error("结果 id 必须是非空字符串");
    }
    const id = item.trim();
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export async function fetchResultById(id) {
  const key = typeof id === "string" ? id.trim() : "";
  if (key === "") {
    throw new Error("缺少结果 id");
  }
  try {
    return await getJson(`/api/results/${encodeURIComponent(key)}`);
  } catch (error) {
    throw new Error(`无法读取结果 ${key}：${error.message}`);
  }
}

export function summarizeResult(result) {
  const date = new Date(result.createdAt);
  const stamp = Number.isNaN(date.getTime())
    ? ""
    : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const prompt = String(result.prompt ?? "").trim().replace(/\s+/g, " ");
  const shortPrompt = prompt.length > 36 ? `${prompt.slice(0, 36)}…` : prompt || "（无提示词）";
  return [stamp, shortPrompt, `${result.width}×${result.height}`, result.presetLabel].filter((item) => item !== "").join(" · ");
}

function partialSuffix(failures) {
  if (failures.length === 0) {
    return "";
  }
  const detail = failures.slice(0, 2).map((item) => `${item.id}：${item.error}`).join("；");
  return `，${failures.length} 个失败（${detail}${failures.length > 2 ? "…" : ""}）`;
}

export async function applyUpdateResults(args) {
  const action = args.action;
  const verb = UPDATE_VERBS[action];
  if (verb === undefined) {
    throw new Error(`不支持的结果操作：${action}`);
  }
  const ids = cleanIds(args.result_ids);
  const outcomes = await Promise.all(ids.map(async (id) => {
    try {
      const updated = action === "favorite" || action === "unfavorite"
        ? await postJson(`/api/results/${encodeURIComponent(id)}/favorite`, { favorite: action === "favorite" })
        : await postJson(`/api/results/${encodeURIComponent(id)}/flags`, { private: action === "private" });
      if (updated === null || typeof updated !== "object") {
        throw new Error("生成结果不存在");
      }
      document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
      return { ok: true, id };
    } catch (error) {
      return { ok: false, id, error: error.message };
    }
  }));
  const success = outcomes.filter((item) => item.ok).length;
  const failures = outcomes.filter((item) => !item.ok);
  if (success === 0) {
    throw new Error(`${verb}失败：${failures.map((item) => `${item.id}：${item.error}`).join("；")}`);
  }
  const message = `已${verb} ${success} 张结果${partialSuffix(failures)}`;
  setStatus(`已${verb}结果`, `${success} 张`);
  return { message };
}

export async function prepareDeleteResults(args) {
  const ids = cleanIds(args.result_ids);
  const results = await Promise.all(ids.map((id) => fetchResultById(id)));
  const details = results.map((result) => summarizeResult(result));
  return {
    ids,
    results,
    details,
    message: `将删除 ${ids.length} 张结果，请确认`,
  };
}

export async function executeDeleteResults(ids) {
  const list = cleanIds(ids);
  const outcomes = await Promise.all(list.map(async (id) => {
    try {
      const deleted = await postJson(`/api/results/${encodeURIComponent(id)}/delete`, {});
      if (deleted !== true) {
        throw new Error("生成结果不存在");
      }
      document.dispatchEvent(new CustomEvent("result-deleted", { detail: id }));
      return { ok: true, id };
    } catch (error) {
      return { ok: false, id, error: error.message };
    }
  }));
  const success = outcomes.filter((item) => item.ok).length;
  const failures = outcomes.filter((item) => !item.ok);
  if (success === 0) {
    throw new Error(`删除失败：${failures.map((item) => `${item.id}：${item.error}`).join("；")}`);
  }
  const message = `已删除 ${success} 张结果${partialSuffix(failures)}`;
  setStatus("已删除结果", `${success} 张`);
  return { message };
}

function findUpscalePreset(explicitId, result) {
  const usable = availablePresets().filter((preset) => preset.upscale === true && (preset.referenceLimit ?? 0) > 0 && preset.usable !== false);
  if (typeof explicitId === "string" && explicitId.trim() !== "") {
    const id = explicitId.trim();
    const preset = usable.find((item) => item.id === id);
    if (preset === undefined) {
      const exists = state.catalog.presets.find((item) => item.id === id);
      if (exists === undefined) {
        throw new Error(`模型 ${id} 不存在`);
      }
      throw new Error(`${exists.label} 不是可用的放大模型`);
    }
    return preset;
  }
  const current = currentPreset();
  if (current !== null && usable.some((item) => item.id === current.id)) {
    return current;
  }
  if (usable.length === 0) {
    throw new Error("当前没有可用的放大模型");
  }
  return usable.find((item) => item.channel === result.channel) ?? usable[0];
}

export async function prepareUseResult(args) {
  const result = await fetchResultById(args.result_id);
  const purpose = args.purpose;
  if (PURPOSE_LABELS[purpose] === undefined) {
    throw new Error(`不支持的使用目的：${purpose}`);
  }
  const imageIndex = args.image_index ?? 0;
  if (!Number.isInteger(imageIndex) || imageIndex < 0) {
    throw new Error("图片序号必须是非负整数");
  }
  const media = Array.isArray(result.images) ? result.images[imageIndex] : undefined;
  if ((purpose === "reference" || purpose === "upscale") && media === undefined) {
    throw new Error(`结果 ${result.id} 没有第 ${imageIndex + 1} 张图片`);
  }
  if ((purpose === "reference" || purpose === "upscale") && (media.kind === "video" || media.mime?.startsWith("video/"))) {
    throw new Error("视频结果不能作为参考图或放大输入");
  }
  let preset = null;
  if (purpose === "reference") {
    const current = currentPreset();
    if (current === null || (current.referenceLimit ?? 0) <= 0) {
      throw new Error("当前模型不支持参考图，请先切换到支持图生图的模型");
    }
    if (state.references.length >= (current.referenceLimit ?? 0)) {
      throw new Error(`参考图数量已满（当前模型最多 ${current.referenceLimit} 张）`);
    }
  } else if (purpose === "regenerate") {
    const available = availablePresets().some((item) => item.id === result.presetId);
    if (!available) {
      throw new Error(`结果所用模型 ${result.presetLabel || result.presetId} 当前不可用`);
    }
    if (result.mode !== "generations") {
      throw new Error("该结果不是文生图结果，原参考图没有随结果保存，无法直接重绘；可先用“作参考图”重新添加参考图");
    }
  } else if (purpose === "upscale") {
    preset = findUpscalePreset(args.preset_id, result);
  }
  return {
    result,
    purpose,
    imageIndex,
    preset,
    summary: summarizeResult(result),
  };
}

export async function applyUseResult(args, prepared = null) {
  const stateInfo = prepared ?? await prepareUseResult(args);
  const { result, purpose, imageIndex, preset } = stateInfo;
  if (purpose === "reference") {
    const outcome = await addLibraryReferences([{ id: result.id, index: imageIndex }]);
    return { message: `已把结果 ${summarizeResult(result)} 加入参考图。${outcome.message}`, needsGeneration: false };
  }
  if (purpose === "replay") {
    await replayResult(result);
    setStatus("已复用结果参数", result.prompt ? String(result.prompt).slice(0, 60) : result.id);
    return { message: `已把结果 ${summaryShort(result)} 的提示词与参数回填画布（未生成）`, needsGeneration: false };
  }
  if (purpose === "regenerate") {
    await replayResult(result);
    setStatus("已回填结果参数", "准备重新生成");
    return { message: `已复用结果 ${summaryShort(result)} 的参数，准备重新生成`, needsGeneration: true };
  }
  if (purpose === "upscale") {
    if (!selectModelPreset(preset.id)) {
      throw new Error(`无法切换到放大模型 ${preset.label}`);
    }
    await addLibraryReferences([{ id: result.id, index: imageIndex }], { replace: true, mode: "edits" });
    if (state.mode !== "edits") {
      state.mode = "edits";
      writeSettings();
      syncUi();
    }
    setStatus("已准备放大", `${preset.label} · 结果 ${summaryShort(result)}`);
    return { message: `已切换到放大模型 ${preset.label} 并把结果 ${summaryShort(result)} 设为参考图，准备放大`, needsGeneration: true };
  }
  throw new Error(`不支持的使用目的：${purpose}`);
}

function summaryShort(result) {
  const prompt = String(result.prompt ?? "").trim().replace(/\s+/g, " ");
  return prompt === "" ? result.id : prompt.length > 24 ? `${prompt.slice(0, 24)}…` : prompt;
}

export function purposeLabel(purpose) {
  return PURPOSE_LABELS[purpose] ?? purpose;
}
