// 生成结果的通用操作：下载、作参考图、复用参数与复制提示词。

import { selectModelPreset } from "../generation/catalog/model-select.js";
import { syncChannel, syncUi } from "../generation/catalog/sync.js";
import { postJson } from "../core/api.js";
import { isMobileWeChat, triggerFileDownload } from "../core/download.js";
import { el, setStatus } from "../core/dom.js";
import { revealTab, syncMobileDock } from "../core/layout.js";
import { openWeChatDownload } from "./wechat-download.js";
import { addReferences } from "../generation/references/actions.js";
import { rememberLoraWeights } from "../loras/weights.js";
import { writeSettings } from "../core/settings.js";
import { MODES, currentPreset, state } from "../core/store.js";

function resultImage(result, index) {
  return result.images?.[index] ?? null;
}

function extensionFor(mime) {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "video/webm") return "webm";
  if (mime === "video/quicktime") return "mov";
  if (mime?.startsWith("video/")) return "mp4";
  return "png";
}

function scopedName(result, index) {
  const stamp = String(result.createdAt ?? "").replace(/[^0-9]/g, "").slice(0, 14) || Date.now();
  const extension = extensionFor(resultImage(result, index)?.mime);
  return `igpu-draw-${stamp}-${index + 1}.${extension}`;
}

export function downloadResultImage(result, index) {
  const image = resultImage(result, index);
  if (image === null) {
    return;
  }
  const fileName = scopedName(result, index);
  if (isMobileWeChat()) {
    openWeChatDownload({
      kind: image.kind === "video" ? "video" : "image",
      url: image.url,
      fileName,
    });
    return;
  }
  triggerFileDownload(image.url, fileName);
}

export async function useResultAsReference(result, index, mode = null) {
  const image = resultImage(result, index);
  if (image === null) {
    return;
  }
  if (image.kind === "video" || image.mime?.startsWith("video/")) {
    setStatus("视频不能作为参考图", "请选择图片结果");
    return;
  }
  const preset = currentPreset();
  if (preset === null || preset.referenceLimit < 1) {
    setStatus("当前模型不支持参考图", "请先在顶栏选择支持图生图的模型");
    return;
  }
  if (state.references.length >= preset.referenceLimit) {
    setStatus("参考图数量已满", `当前模型最多接收 ${preset.referenceLimit} 张参考图`);
    return;
  }
  const targetMode = typeof mode === "string" && MODES[mode] !== undefined
    ? mode
    : state.mode === "generations" ? "edits" : state.mode;
  if (targetMode === "inpaint" && preset.mask !== true) {
    setStatus("当前模型不支持局部重绘", "请先在顶栏选择支持蒙版的模型");
    return;
  }
  try {
    const response = await fetch(image.url);
    if (!response.ok) {
      throw new Error(`读取图片失败（${response.status}）`);
    }
    const blob = await response.blob();
    addReferences([blob]);
    state.mode = targetMode;
    syncUi();
    await syncChannel();
    writeSettings();
    revealTab("compose");
    setStatus(
      targetMode === "inpaint" ? "已进入局部重绘" : targetMode === "edits" ? "已进入图生图" : "已加入参考图",
      targetMode === "inpaint" ? "在画布上涂抹需要修改的区域" : "第一张参考图就是这张图",
    );
  } catch (error) {
    setStatus("加入参考图失败", error.message);
  }
}

export async function toggleResultFavorite(result) {
  try {
    const updated = await postJson(`/api/results/${result.id}/favorite`, {
      favorite: result.favorite !== true,
    });
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    result.favorite = updated.favorite === true;
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(result.favorite ? "已收藏结果" : "已取消收藏", "");
    return updated;
  } catch (error) {
    setStatus("收藏失败", error.message);
    return null;
  }
}

export async function setResultFlags(result, patch) {
  try {
    const updated = await postJson(`/api/results/${result.id}/flags`, patch);
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    Object.assign(result, {
      nsfw: updated.nsfw,
      private: updated.private,
      favorite: updated.favorite,
    });
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(
      patch.nsfw === true ? "已标记 NSFW" : patch.nsfw === false ? "已取消 NSFW 标记" : patch.private === true ? "已移入私密空间" : "已移出私密空间",
      result.prompt ?? "",
    );
    return updated;
  } catch (error) {
    setStatus("更新结果标记失败", error.message);
    return null;
  }
}

export async function deleteResult(result) {
  const confirmed = window.confirm("删除这次生成结果？\n\n图片与参数记录会从磁盘删除，此操作无法撤销。");
  if (!confirmed) {
    return false;
  }
  try {
    await postJson(`/api/results/${result.id}/delete`, {});
    document.dispatchEvent(new CustomEvent("result-deleted", { detail: result.id }));
    setStatus("结果已删除", result.id);
    return true;
  } catch (error) {
    setStatus("删除结果失败", error.message);
    return false;
  }
}

export async function copyResultPrompt(result) {
  if (typeof navigator.clipboard?.writeText !== "function") {
    setStatus("无法复制", "当前浏览器不支持剪贴板写入");
    return;
  }
  try {
    await navigator.clipboard.writeText(result.prompt ?? "");
    setStatus("提示词已复制", "");
  } catch (error) {
    setStatus("复制失败", error.message);
  }
}

function setNumeric(input, value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    input.value = String(value);
  }
}

export async function replayResult(result) {
  const preset = state.catalog.presets.find((item) => item.id === result.presetId);
  if (preset !== undefined) {
    selectModelPreset(preset.id);
  }

  if (typeof result.mode === "string" && MODES[result.mode] !== undefined) {
    state.mode = result.mode;
  }
  if (typeof result.prompt === "string") {
    el.prompt.value = result.prompt;
  }
  if (typeof result.negativePrompt === "string") {
    el.negativePrompt.value = result.negativePrompt;
  }
  syncMobileDock();
  setNumeric(el.width, result.width);
  setNumeric(el.height, result.height);
  setNumeric(el.steps, result.steps);
  setNumeric(el.cfg, result.cfgScale);
  setNumeric(el.count, result.batchSize);
  setNumeric(el.denoisingStrength, result.strength);
  setNumeric(el.seed, result.seed);
  el.randomSeedMode.checked = false;
  if (typeof result.sampler === "string") {
    el.samplerSelect.value = result.sampler;
  }
  if (typeof result.scheduler === "string") {
    el.schedulerSelect.value = result.scheduler;
  }

  state.loras = Array.isArray(result.loras)
    ? result.loras
        .filter((item) => item !== null && typeof item === "object" && typeof item.id === "string" && item.id !== "")
        .map((item) => ({
          id: item.id,
          label: typeof item.label === "string" && item.label !== "" ? item.label : item.id,
          weight: typeof item.weight === "number" ? item.weight : 1,
          file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
          trigger: typeof item.trigger === "string" ? item.trigger : "",
        }))
    : [];

  rememberLoraWeights(result.channel, state.loras);
  syncUi();
  revealTab("compose");
  writeSettings();
  setStatus(
    "参数已回填",
    result.mode === "generations"
      ? "可以直接再次生成"
      : result.referenceCount > 0
        ? "参考图与蒙版需要重新添加"
        : "需要重新添加参考图",
  );
  await syncChannel();
}
