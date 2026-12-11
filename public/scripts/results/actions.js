// 生成结果的通用操作：下载、作参考图、复用参数与复制提示词。

import { applyPresetDefaults, syncChannel, syncUi } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { revealTab } from "../core/layout.js";
import { addReferences } from "../generation/references.js";
import { writeSettings } from "../core/settings.js";
import { MODES, state } from "../core/store.js";

export function resultImage(result, index) {
  return result.images?.[index] ?? null;
}

function scopedName(result, index) {
  const stamp = String(result.createdAt ?? "").replace(/[^0-9]/g, "").slice(0, 14) || Date.now();
  const extension = resultImage(result, index)?.mime === "image/jpeg" ? "jpg" : "png";
  return `igpu-draw-${stamp}-${index + 1}.${extension}`;
}

export function downloadResultImage(result, index) {
  const image = resultImage(result, index);
  if (image === null) {
    return;
  }
  const link = document.createElement("a");
  link.href = image.url;
  link.download = scopedName(result, index);
  link.click();
}

export async function useResultAsReference(result, index) {
  const image = resultImage(result, index);
  if (image === null) {
    return;
  }
  try {
    const response = await fetch(image.url);
    if (!response.ok) {
      throw new Error(`读取图片失败（${response.status}）`);
    }
    const blob = await response.blob();
    addReferences([blob]);
    revealTab("compose");
    setStatus("已加入参考图", "第一张参考图就是这张图");
  } catch (error) {
    setStatus("加入参考图失败", error.message);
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
    state.presetId = preset.id;
    el.modelSelect.value = preset.id;
    applyPresetDefaults();
    document.dispatchEvent(new CustomEvent("model-selected"));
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
