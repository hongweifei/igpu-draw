// AI 帮画的候选附件与上下文摘要：媒体筛选、内容库选择与芯片提示。

import { el, setStatus } from "../core/dom.js";
import { MODES, state } from "../core/store.js";
import { create } from "../core/ui.js";
import { openContentLibraryPicker } from "../generation/reference-library.js";
import { onlineModelById, onlineModelLabel } from "../models/online-options.js";
import { drawState } from "./draw-state.js";
import { clearError, showError } from "./draw-view.js";
import { assistantImagePresets, assistantSettings } from "./settings-store.js";

export function selectedModel(settings = assistantSettings()) {
  return onlineModelById(settings.onlineModelId);
}

export function selectedImagePreset(settings = assistantSettings()) {
  return assistantImagePresets().find((preset) => preset.id === settings.imagePresetId) ?? null;
}

function mediaKind(file) {
  if (file.type.startsWith("image/")) {
    return "image";
  }
  if (file.type.startsWith("video/")) {
    return "video";
  }
  return null;
}

export function candidateKind(item) {
  return mediaKind(item.file);
}

function mediaAccepted(settings, kind) {
  const selected = selectedModel(settings);
  return selected !== null && selected.model.input.includes(kind);
}

function acceptedMedia(settings) {
  return ["image", "video"].filter((kind) => mediaAccepted(settings, kind));
}

function attachmentLabel(settings) {
  if (mediaAccepted(settings, "image") && mediaAccepted(settings, "video")) {
    return "添加图片或视频";
  }
  if (mediaAccepted(settings, "video")) {
    return "添加视频";
  }
  return "添加图片";
}

export function clearCandidates() {
  for (const item of drawState.candidates) {
    URL.revokeObjectURL(item.url);
  }
  drawState.candidates = [];
  renderCandidates();
}

export function renderCandidates() {
  el.aiDrawCandidates.replaceChildren();
  el.aiDrawCandidates.hidden = drawState.candidates.length === 0;
  if (drawState.candidates.length === 0) {
    return;
  }
  drawState.candidates.forEach((item, index) => {
    const box = create("div", "ai-candidate");
    box.title = item.file.name;
    const media = item.file.type.startsWith("video/") ? create("video", "ai-candidate-media") : create("img", "ai-candidate-media");
    media.src = item.url;
    if (media instanceof HTMLVideoElement) {
      media.muted = true;
      media.preload = "metadata";
    } else {
      media.alt = `候选附件 ${index + 1}`;
    }
    const remove = create("button", "ai-candidate-remove", "×");
    remove.type = "button";
    remove.setAttribute("aria-label", `移除候选附件 ${index + 1}`);
    remove.addEventListener("click", () => {
      const [removed] = drawState.candidates.splice(index, 1);
      if (removed !== undefined) {
        URL.revokeObjectURL(removed.url);
      }
      renderCandidates();
      renderContext();
    });
    box.append(media, remove);
    el.aiDrawCandidates.append(box);
  });
  const clear = create("button", "ghost tiny ai-candidate-clear", "清空");
  clear.type = "button";
  clear.addEventListener("click", () => {
    clearCandidates();
    renderContext();
  });
  el.aiDrawCandidates.append(clear);
}

export function addCandidates(files) {
  const settings = assistantSettings();
  const accepted = acceptedMedia(settings);
  if (accepted.length === 0) {
    showError("当前在线模型没有启用附件输入。");
    return;
  }
  let added = false;
  let rejected = false;
  for (const file of files) {
    const kind = mediaKind(file);
    if (kind === null || !mediaAccepted(settings, kind)) {
      rejected = true;
      continue;
    }
    if (drawState.candidates.length >= 10) {
      break;
    }
    drawState.candidates.push({ file, url: URL.createObjectURL(file) });
    added = true;
  }
  if (rejected) {
    showError(`当前在线模型只接受${accepted.map((kind) => (kind === "image" ? "图片" : "视频")).join("与")}。`);
  } else {
    clearError();
  }
  if (!added) {
    return;
  }
  renderCandidates();
  renderContext();
}

export function openAssistantLibrary() {
  const settings = assistantSettings();
  if (!mediaAccepted(settings, "image")) {
    showError("当前在线模型不接受图片附件。");
    return;
  }
  const limit = Math.max(0, 10 - drawState.candidates.length);
  if (limit === 0) {
    showError("附件数量已满，最多 10 个。");
    return;
  }
  openContentLibraryPicker({
    title: "从内容库添加附件",
    hint: "选择图片作为助手附件；最多 10 个附件，数量受当前助手模型限制。",
    limit,
    confirmLabel: "加入附件",
    returnFocus: el.aiDrawLibrary,
    onPick: async (files) => {
      const before = drawState.candidates.length;
      addCandidates(files);
      const added = drawState.candidates.length - before;
      if (added === 0) {
        return false;
      }
      setStatus(`已从内容库加入 ${added} 张附件`, "可以继续发送消息");
      return true;
    },
  });
}

export function filterCandidates(settings) {
  if (selectedModel(settings) === null) {
    return;
  }
  const kept = drawState.candidates.filter((item) => mediaAccepted(settings, candidateKind(item)));
  for (const item of drawState.candidates) {
    if (!kept.includes(item)) {
      URL.revokeObjectURL(item.url);
    }
  }
  drawState.candidates = kept;
  renderCandidates();
}

export function renderContext() {
  const settings = assistantSettings();
  const preset = selectedImagePreset(settings);
  const selected = selectedModel(settings);
  el.aiDrawLibrary.hidden = !mediaAccepted(settings, "image") || drawState.candidates.length >= 10;
  const chips = [
    preset === null ? "未选择图像模型" : preset.label,
    MODES[state.mode].label,
    `${el.width.value} × ${el.height.value}`,
    selected === null ? "在线模型未配置" : `${selected.provider.name} · ${onlineModelLabel(selected.model)}`,
  ];
  const images = drawState.candidates.filter((item) => candidateKind(item) === "image").length;
  const videos = drawState.candidates.filter((item) => candidateKind(item) === "video").length;
  if (images > 0) {
    chips.push(`候选图片 ${images}`);
  }
  if (videos > 0) {
    chips.push(`候选视频 ${videos}`);
  }
  if (state.references.length > 0) {
    chips.push(`已有参考图 ${state.references.length}`);
  }
  if (state.loras.length > 0) {
    chips.push(`LoRA ${state.loras.length}`);
  }
  const chipNodes = chips.map((text) => create("span", "ai-context-chip", text));
  if (images > 0 && !mediaAccepted(settings, "image")) {
    chipNodes.push(create("span", "ai-context-chip is-warning", "助手不接收图片"));
  }
  if (videos > 0 && !mediaAccepted(settings, "video")) {
    chipNodes.push(create("span", "ai-context-chip is-warning", "助手不接收视频"));
  }
  if (preset !== null && state.references.length > 0 && preset.referenceLimit === 0) {
    chipNodes.push(create("span", "ai-context-chip is-warning", "选定图像模型不支持参考图"));
  } else if (preset !== null && state.references.length > preset.referenceLimit) {
    chipNodes.push(create("span", "ai-context-chip is-warning", `最多 ${preset.referenceLimit} 张参考图`));
  }
  el.aiDrawContext.replaceChildren(...chipNodes);
  const attachLabel = attachmentLabel(settings);
  el.aiDrawAttach.title = attachLabel;
  el.aiDrawAttach.setAttribute("aria-label", attachLabel);
  el.aiDrawAttach.hidden = acceptedMedia(settings).length === 0;
  el.aiDrawMedia.accept = acceptedMedia(settings)
    .map((kind) => (kind === "image" ? "image/png,image/jpeg,image/webp" : "video/mp4,video/webm"))
    .join(",");
}
