// AI 帮画：对话生成提示词与负向词，并使用手动选定的图像模型。

import { postEventStream } from "../core/api.js";
import { blobToBase64, el, setStatus } from "../core/dom.js";
import { revealTab } from "../core/layout.js";
import { writeSettings } from "../core/settings.js";
import { selectModelPreset } from "../generation/catalog.js";
import { CHAT_KEY, MODES, readStored, removeStored, state, writeStored } from "../core/store.js";
import { create } from "../core/ui.js";
import { addReferences } from "../generation/references.js";
import { openContentLibraryPicker } from "../generation/reference-library.js";
import {
  assistantConfigured,
  assistantImagePresets,
  assistantSettings,
  assistantSettingsIssue,
  openAssistantSettings,
  updateAssistantImageModel,
  updateAssistantStyle,
} from "./settings.js";
import {
  onlineModelById,
  onlineModelLabel,
  loadOnlineOptions,
} from "../models/online-options.js";
import { createPicker } from "./select.js";

const STYLE_OPTIONS = [
  { value: "auto", label: "自动", meta: "由助手判断" },
  { value: "natural", label: "自然语言", meta: "连贯英文描述" },
  { value: "tags", label: "标签式", meta: "英文逗号分隔" },
];

let imagePicker = null;
let stylePicker = null;
const coarsePointer = window.matchMedia("(pointer: coarse)");

const INSPIRATIONS = [
  [
    {
      title: "人物立绘",
      hint: "银发红眼，雨夜霓虹街头，电影感",
      prompt: "银发红眼的少女，黑色卫衣，站在雨夜霓虹街头，电影感构图，冷色调，精细人物立绘",
    },
    {
      title: "产品摄影",
      hint: "蓝色马克杯，木质桌面，柔和棚拍光",
      prompt: "一只蓝色陶瓷马克杯，放在浅色木质桌面，柔和棚拍光，干净背景，产品摄影",
    },
    {
      title: "场景",
      hint: "黄昏灯塔，薄雾，胶片质感",
      prompt: "黄昏的海边灯塔，薄雾笼罩，胶片质感，广角构图，安静而辽阔",
    },
    {
      title: "二次元",
      hint: "夏日祭典，浴衣少女，烟花",
      prompt: "夏日祭典上的浴衣少女，烟花在夜空绽放，暖色灯笼，热闹的街道，精致二次元插画",
    },
    {
      title: "概念设计",
      hint: "机械鲸鱼，云海，巨大尺度",
      prompt: "巨大的机械鲸鱼游过云海，渺小的人类站在浮空岛边缘，史诗感概念设计",
    },
    {
      title: "海报",
      hint: "极简构成，黑红配色，大面积留白",
      prompt: "极简主义艺术展海报，大面积留白，黑红配色，几何构成，现代平面设计",
    },
  ],
  [
    {
      title: "角色设定",
      hint: "赛博朋克医生，义体细节，三视图",
      prompt: "赛博朋克风格的女性医生，机械义体和发光纹路，冷静神情，角色设定三视图，细节丰富",
    },
    {
      title: "室内空间",
      hint: "日式庭院，午后光线，木质长廊",
      prompt: "安静的日式庭院，木质长廊，午后斑驳的光线，绿植与石灯笼，建筑摄影",
    },
    {
      title: "美食",
      hint: "热气腾腾的拉面，近距离特写",
      prompt: "一碗热气腾腾的豚骨拉面，溏心蛋与叉烧，蒸汽升腾，木质吧台，暖光美食摄影",
    },
    {
      title: "幻想生物",
      hint: "水晶鹿，森林晨雾，神秘氛围",
      prompt: "由水晶构成的鹿，站在晨雾弥漫的森林中，微光折射，神秘幻想插画",
    },
    {
      title: "服装设计",
      hint: "未来主义礼服，金属与丝绸",
      prompt: "未来主义高级定制礼服，金属质感与流动丝绸结合，秀场灯光，时尚服装设计",
    },
    {
      title: "电影镜头",
      hint: "雨夜车窗，霓虹倒影，中景",
      prompt: "雨夜出租车窗外，霓虹灯倒影在玻璃上，中景构图，电影镜头，浅景深",
    },
  ],
];
let inspirationIndex = 0;
let messages = [];
let busy = false;
let streaming = null;
let streamNodes = null;
let previousFocus = null;
let candidates = [];


function toolHistoryText(call) {
  const args = call?.arguments ?? {};
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  return `[工具 ${call.name}：${prompt}]`;
}

function historyText(item) {
  const text = typeof item.history === "string" && item.history !== ""
    ? item.history
    : item.result === undefined
      ? item.content ?? ""
      : [
        item.result.reply ?? "",
        ...(Array.isArray(item.result.toolCalls)
          ? item.result.toolCalls.map(toolHistoryText).filter((value) => value !== "")
          : []),
        ...(Array.isArray(item.result.readSteps)
          ? item.result.readSteps.map((step) => `[读取 ${step.path ?? ""}${step.error === undefined ? "" : "：失败"}]`)
          : []),
      ].filter((value) => value !== "").join("\n");
  return text.replace(/\[工具 ([A-Za-z0-9_-]+) · [^：]+：/g, "[工具 $1：");
}

function persistChat() {
  const saved = messages
    .slice(-40)
    .map((item) => {
      const content = item.result?.reply ?? item.content ?? "";
      const history = historyText(item);
      if (content === "" && history === "") {
        return null;
      }
      return {
        role: item.role,
        content: content.slice(0, 12000),
        history: history.slice(0, 16000),
        ...(item.result?.reasoning === undefined ? {} : { reasoning: item.result.reasoning.slice(0, 16000) }),
        ...(Array.isArray(item.result?.webSteps) ? { webSteps: item.result.webSteps } : {}),
        ...(Array.isArray(item.result?.readSteps) ? { readSteps: item.result.readSteps } : {}),
      };
    })
    .filter((item) => item !== null);
  try {
    writeStored(CHAT_KEY, saved);
  } catch {
    removeStored(CHAT_KEY);
  }
}

function restoreChat() {
  const saved = readStored(CHAT_KEY);
  if (!Array.isArray(saved)) {
    return;
  }
  messages = saved
    .filter((item) => item !== null && typeof item === "object" && (item.role === "user" || item.role === "assistant"))
    .map((item) => {
      const content = typeof item.content === "string" ? item.content : "";
      const history = typeof item.history === "string" ? item.history : content;
      if (item.role === "user") {
        return { role: "user", content, history };
      }
      return {
        role: "assistant",
        content,
        history,
        result: {
          reply: content,
          toolCalls: [],
          ...(typeof item.reasoning === "string" && item.reasoning !== "" ? { reasoning: item.reasoning } : {}),
          ...(Array.isArray(item.webSteps) ? { webSteps: item.webSteps } : {}),
          ...(Array.isArray(item.readSteps) ? { readSteps: item.readSteps } : {}),
        },
      };
    });
}

function updateContextUsage(usage) {
  const node = el.aiDrawContextUsage;
  if (usage === null || usage === undefined || !Number.isFinite(Number(usage.limit))) {
    node.hidden = true;
    node.textContent = "";
    node.title = "";
    return;
  }
  const compact = (value) => (value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value));
  const used = Number(usage.used) || 0;
  const limit = Number(usage.limit) || 0;
  node.hidden = false;
  node.textContent = `上下文 ${compact(used)} / ${compact(limit)}`;
  node.classList.toggle("is-warning", limit > 0 && used / limit > 0.9);
  const dropped = Number(usage.droppedMessages) || 0;
  node.title = dropped > 0
    ? `已发送 ${usage.historyMessages} 条历史，省略 ${dropped} 条较早消息`
    : `已发送 ${usage.historyMessages} 条历史`;
}

function clearError() {
  el.aiDrawError.hidden = true;
  el.aiDrawError.textContent = "";
}

function showError(message) {
  el.aiDrawError.textContent = message;
  el.aiDrawError.hidden = false;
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

function selectedModel(settings = assistantSettings()) {
  return onlineModelById(settings.onlineModelId);
}

function selectedImagePreset(settings = assistantSettings()) {
  return assistantImagePresets().find((preset) => preset.id === settings.imagePresetId) ?? null;
}

function renderImageModelOptions() {
  if (imagePicker === null) {
    return;
  }
  const settings = assistantSettings();
  const presets = assistantImagePresets();
  imagePicker.setOptions(
    presets.map((preset) => ({
      value: preset.id,
      label: preset.label,
      group: preset.channelLabel,
      meta: preset.note,
    })),
    presets.some((preset) => preset.id === settings.imagePresetId) ? settings.imagePresetId : "",
  );
}

function applyImagePreset(preset) {
  if (preset === null || preset.id === state.presetId) {
    return;
  }
  selectModelPreset(preset.id);
}

function mediaAccepted(settings, kind) {
  const selected = selectedModel(settings);
  return selected !== null && selected.model.input.includes(kind);
}

function acceptedMedia(settings) {
  return ["image", "video"].filter((kind) => mediaAccepted(settings, kind));
}

function candidateKind(item) {
  return mediaKind(item.file);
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

function clearCandidates() {
  for (const item of candidates) {
    URL.revokeObjectURL(item.url);
  }
  candidates = [];
  renderCandidates();
}

function renderCandidates() {
  el.aiDrawCandidates.replaceChildren();
  el.aiDrawCandidates.hidden = candidates.length === 0;
  if (candidates.length === 0) {
    return;
  }
  candidates.forEach((item, index) => {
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
      const [removed] = candidates.splice(index, 1);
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

function addCandidates(files) {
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
    if (candidates.length >= 10) {
      break;
    }
    candidates.push({ file, url: URL.createObjectURL(file) });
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

function openAssistantLibrary() {
  const settings = assistantSettings();
  if (!mediaAccepted(settings, "image")) {
    showError("当前在线模型不接受图片附件。");
    return;
  }
  const limit = Math.max(0, 10 - candidates.length);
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
      const before = candidates.length;
      addCandidates(files);
      const added = candidates.length - before;
      if (added === 0) {
        return false;
      }
      setStatus(`已从内容库加入 ${added} 张附件`, "可以继续发送消息");
      return true;
    },
  });
}

function filterCandidates(settings) {
  if (selectedModel(settings) === null) {
    return;
  }
  const kept = candidates.filter((item) => mediaAccepted(settings, candidateKind(item)));
  for (const item of candidates) {
    if (!kept.includes(item)) {
      URL.revokeObjectURL(item.url);
    }
  }
  candidates = kept;
  renderCandidates();
}

function renderContext() {
  const settings = assistantSettings();
  const preset = selectedImagePreset(settings);
  const selected = selectedModel(settings);
  el.aiDrawLibrary.hidden = !mediaAccepted(settings, "image") || candidates.length >= 10;
  const chips = [
    preset === null ? "未选择图像模型" : preset.label,
    MODES[state.mode].label,
    `${el.width.value} × ${el.height.value}`,
    selected === null ? "在线模型未配置" : `${selected.provider.name} · ${onlineModelLabel(selected.model)}`,
  ];
  const images = candidates.filter((item) => candidateKind(item) === "image").length;
  const videos = candidates.filter((item) => candidateKind(item) === "video").length;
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

function greeting() {
  const hour = new Date().getHours();
  const part = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  return `${part}，今天想画点什么？`;
}

function refreshConfig() {
  const settings = assistantSettings();
  filterCandidates(settings);
  stylePicker?.setValue(["auto", "tags", "natural"].includes(settings.style) ? settings.style : "auto");
  renderImageModelOptions();
  el.aiDrawSettings.textContent = assistantConfigured() ? "助手设置" : "配置助手";
  renderContext();
  if (messages.length === 0) {
    renderChat();
  }
}

function intro() {
  const box = create("div", "ai-draw-intro");
  box.append(
    create("p", "ai-draw-greeting", greeting()),
    create("p", "hint", "直接说白话即可。我会写英文提示词与负向词，并使用你选择的图像模型。"),
  );
  if (!assistantConfigured()) {
    box.append(
      create("p", "hint", "助手尚未配置。先在右上角选择助手模型与图像模型，保存后就能开始对话。"),
    );
  }
  const cards = create("div", "ai-draw-cards");
  const set = INSPIRATIONS[inspirationIndex % INSPIRATIONS.length];
  set.forEach((item, index) => {
    const card = create("button", `ai-draw-card tone-${index}`, "");
    card.type = "button";
    card.append(create("strong", "", item.title), create("span", "", item.hint));
    card.title = item.prompt;
    card.addEventListener("click", () => {
      el.aiDrawInput.value = item.prompt;
      el.aiDrawInput.focus();
    });
    cards.append(card);
  });
  const refresh = create("button", "ghost tiny ai-draw-refresh", "换一批灵感");
  refresh.type = "button";
  refresh.addEventListener("click", () => {
    inspirationIndex += 1;
    renderChat();
  });
  box.append(cards, refresh);
  return box;
}

function applyToolCall(result, call, options = {}) {
  const args = call.arguments ?? {};
  const generate = options.generate === true;
  if (generate && state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再执行");
    return false;
  }
  const preset = selectedImagePreset();
  if (preset === null) {
    setStatus("未选择图像模型", "请在 AI 帮画或助手设置中选择图像模型");
    openAssistantSettings("请选择图像模型。", el.assistantImageModel);
    return false;
  }
  if (preset.id !== state.presetId) {
    applyImagePreset(preset);
    setStatus("AI 已切换到选定模型", preset.label);
  }
  if (preset.fixedBatch === true) {
    el.count.value = "1";
  }
  if (!call.referencesApplied && Array.isArray(args.referenceIndices) && args.referenceIndices.length > 0) {
    const chosen = args.referenceIndices
      .map((index) => result.candidateImages?.[index])
      .filter((item) => item !== undefined);
    if (chosen.length > 0) {
      addReferences(chosen.map((item) => item.file));
    }
    call.referencesApplied = true;
  }
  el.prompt.value = args.prompt;
  el.negativePrompt.value = typeof args.negativePrompt === "string" ? args.negativePrompt : "";
  if (Number.isInteger(args.width) && args.width >= 64) {
    el.width.value = String(args.width);
  }
  if (Number.isInteger(args.height) && args.height >= 64) {
    el.height.value = String(args.height);
  }
  if (preset.fixedBatch !== true && Number.isInteger(args.count) && args.count >= 1 && args.count <= 8) {
    el.count.value = String(args.count);
  }
  writeSettings();
  renderContext();
  if (generate) {
    call.executed = "generate";
    revealTab("compose");
    closeAiDraw();
    setStatus("AI 已调用绘图工具", "正在开始生成");
    el.generate.click();
    return true;
  }
  call.executed = "prompt";
  if (options.close === true) {
    revealTab("compose");
    closeAiDraw();
    setStatus("AI 提示词已填入", "可以继续修改或直接生成");
  } else {
    setStatus("AI 提示词已自动填入", "可以继续修改或直接生成");
  }
  return true;
}

function toolCard(result, call) {
  if (call === null || typeof call !== "object" || typeof call.name !== "string") {
    return null;
  }
  const box = create("div", "ai-tool-call");
  const head = create("div", "ai-tool-call-head");
  const status = call.executed === "generate"
    ? "已执行"
    : call.executed === "prompt" ? "已填入画布" : "等待执行";
  head.append(
    create("span", "ai-tool-call-badge", "TOOL"),
    create("strong", "", call.name),
    create("span", "ai-tool-call-status", status),
  );
  box.append(
    head,
    create("span", "ai-tool-call-detail", call.name === "generate_image" ? "调用本地图像生成工具" : "把提示词与参数填入画布"),
  );
  const chips = [];
  const preset = state.catalog.presets.find((item) => item.id === state.presetId);
  if (preset !== undefined) {
    chips.push(create("span", "ai-message-model", `使用 ${preset.label}`));
  }
  if (result.mediaFallback) {
    chips.push(create("span", "ai-message-model is-warning", "附件未发送 · 模型不支持"));
  } else if (result.candidateCount > 0 && call.arguments?.useImages === true) {
    chips.push(create("span", "ai-message-model", "已参考候选图片"));
  }
  if (Array.isArray(call.arguments?.referenceIndices) && call.arguments.referenceIndices.length > 0) {
    chips.push(create("span", "ai-message-model", call.referencesApplied ? "已加入参考图" : `加入参考图 ${call.arguments.referenceIndices.length} 张`));
  }
  if (chips.length > 0) {
    const row = create("div", "ai-message-chips");
    row.append(...chips);
    box.append(row);
  }
  const prompt = create("pre", "ai-message-prompt", call.arguments?.prompt ?? "");
  box.append(prompt);
  if (typeof call.arguments?.negativePrompt === "string" && call.arguments.negativePrompt !== "") {
    const negative = create("details", "ai-message-negative");
    negative.append(
      create("summary", "", "负向词"),
      create("p", "", call.arguments.negativePrompt),
    );
    box.append(negative);
  }
  if (call.executed === undefined) {
    const run = create("button", "primary small", call.name === "generate_image" ? "执行绘图" : "填入画布");
    run.type = "button";
    run.addEventListener("click", () => {
      if (applyToolCall(result, call, { generate: call.name === "generate_image", close: true })) {
        renderChat();
      }
    });
    box.append(run);
  }
  return box;
}

function reasoningDetails(text, open = false) {
  if (typeof text !== "string" || text.trim() === "") {
    return null;
  }
  const details = create("details", "ai-message-thinking");
  details.open = open;
  details.append(create("summary", "", open ? "思考中…" : "思考过程"));
  details.append(create("p", "", text));
  return details;
}

function webDetails(webSteps) {
  if (!Array.isArray(webSteps) || webSteps.length === 0) {
    return null;
  }
  const details = create("details", "ai-message-web");
  details.append(create("summary", "", "联网搜索与浏览"));
  for (const step of webSteps) {
    if (step.type === "search") {
      const block = create("div", "ai-web-step");
      block.append(create("strong", "", `搜索：${step.query}`));
      for (const item of (step.results ?? []).slice(0, 6)) {
        const link = create("a", "", item.title || item.url);
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noreferrer";
        block.append(link);
      }
      if (typeof step.error === "string" && step.error !== "") {
        block.append(create("p", "ai-web-error", step.error));
      }
      details.append(block);
    } else if (step.type === "fetch") {
      const block = create("div", "ai-web-step");
      const link = create("a", "", step.title || step.url);
      link.href = step.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      block.append(create("strong", "", "网页："), link);
      if (typeof step.error === "string" && step.error !== "") {
        block.append(create("p", "ai-web-error", step.error));
      }
      details.append(block);
    }
  }
  return details;
}

function fileDetails(readSteps) {
  if (!Array.isArray(readSteps) || readSteps.length === 0) {
    return null;
  }
  const details = create("details", "ai-message-web");
  details.append(create("summary", "", "读取本地文件"));
  for (const step of readSteps) {
    const block = create("div", "ai-web-step");
    block.append(create("strong", "", step.path ?? "未知路径"));
    const facts = [];
    if (step.kind === "directory") {
      facts.push(`${step.entries ?? 0} 项`);
    } else if (step.kind === "text") {
      facts.push(`${step.lines ?? 0} 行`);
      if (Number.isInteger(step.offset) && Number.isInteger(step.endLine)) {
        facts.push(`第 ${step.offset} 到 ${step.endLine} 行`);
      }
    } else if (step.kind === "image") {
      facts.push(step.mime || "图片");
      if (Number.isInteger(step.width) && Number.isInteger(step.height)) {
        facts.push(`${step.width}×${step.height}`);
      }
    } else if (step.kind === "binary") {
      facts.push(step.mime || "二进制");
    }
    if (Number.isFinite(step.bytes) && step.bytes > 0) {
      facts.push(`${step.bytes} 字节`);
    }
    if (step.truncated === true) {
      facts.push("已截断");
    }
    if (facts.length > 0) {
      block.append(create("span", "hint", facts.join(" · ")));
    }
    if (typeof step.error === "string" && step.error !== "") {
      block.append(create("p", "ai-web-error", step.error));
    }
    details.append(block);
  }
  return details;
}

function resultBubble(result) {
  const message = create("div", "ai-message assistant");
  const thinking = reasoningDetails(result.reasoning);
  if (thinking !== null) {
    message.append(thinking);
  }
  const web = webDetails(result.webSteps);
  if (web !== null) {
    message.append(web);
  }
  const files = fileDetails(result.readSteps);
  if (files !== null) {
    message.append(files);
  }
  message.append(create("p", "ai-message-reply", result.reply || "已准备好结果。"));
  const calls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
  for (const call of calls) {
    const card = toolCard(result, call);
    if (card !== null) {
      message.append(card);
    }
  }
  return message;
}

function userBubble(item) {
  const message = create("div", "ai-message user");
  if (Array.isArray(item.media) && item.media.length > 0) {
    const media = create("div", "ai-message-media");
    for (const itemMedia of item.media) {
      const node = itemMedia.file.type.startsWith("video/") ? create("video", "ai-message-media-node") : create("img", "ai-message-media-node");
      node.src = itemMedia.url;
      node.title = itemMedia.file.name;
      if (node instanceof HTMLVideoElement) {
        node.muted = true;
        node.controls = true;
        node.preload = "metadata";
      } else {
        node.alt = itemMedia.file.name;
      }
      media.append(node);
    }
    message.append(media);
  }
  if (item.content !== "") {
    message.append(create("p", "ai-message-reply", item.content));
  }
  return message;
}

function updateStreaming() {
  if (streamNodes === null || streaming === null) {
    return;
  }
  const hasReply = streaming.reply !== "";
  const hasReasoning = streaming.reasoning !== "";
  streamNodes.spinner.hidden = hasReply;
  streamNodes.reply.textContent = hasReply ? streaming.reply : "正在理解画面…";
  if (streamNodes.thinking !== null) {
    streamNodes.thinking.hidden = !hasReasoning;
    if (hasReasoning) {
      streamNodes.thinking.open = !hasReply;
      streamNodes.thinkingText.textContent = streaming.reasoning;
    }
  }
  streamNodes.status.textContent = streaming.webStatus
    ?? streaming.readStatus
    ?? (streaming.mediaFallback
      ? "附件未发送，正在改用文字…"
      : hasReasoning && !hasReply
        ? "正在思考…"
        : "正在生成…");
  el.aiDrawChat.scrollTop = el.aiDrawChat.scrollHeight;
}

function streamingBubble() {
  const message = create("div", "ai-message assistant streaming");
  const spinner = create("span", "ai-draw-message-spinner");
  const thinking = create("details", "ai-message-thinking");
  thinking.hidden = true;
  thinking.append(create("summary", "", "思考中…"));
  const thinkingText = create("p", "");
  thinking.append(thinkingText);
  const reply = create("p", "ai-message-reply");
  const status = create("span", "ai-message-stream-status", "正在连接…");
  message.append(spinner, thinking, reply, status);
  streamNodes = { spinner, thinking, thinkingText, reply, status };
  updateStreaming();
  return message;
}

function renderChat() {
  el.aiDrawChat.replaceChildren();
  streamNodes = null;
  if (messages.length === 0 && streaming === null) {
    el.aiDrawChat.append(intro());
    return;
  }
  for (const item of messages) {
    if (item.role === "user") {
      el.aiDrawChat.append(userBubble(item));
    } else if (item.role === "assistant" && item.result !== undefined) {
      el.aiDrawChat.append(resultBubble(item.result));
    } else {
      el.aiDrawChat.append(create("div", "ai-message assistant", item.content));
    }
  }
  if (streaming !== null) {
    el.aiDrawChat.append(streamingBubble());
  }
  el.aiDrawChat.scrollTop = el.aiDrawChat.scrollHeight;
}

async function send() {
  if (busy) {
    return;
  }
  const content = el.aiDrawInput.value.trim();
  if (content === "" && candidates.length === 0) {
    showError("请描述你想画的内容，或添加附件。");
    el.aiDrawInput.focus();
    return;
  }
  if (!assistantConfigured()) {
    try {
      await loadOnlineOptions();
    } catch (error) {
      showError(error.message);
      return;
    }
  }
  const settings = assistantSettings();
  const issue = assistantSettingsIssue(settings);
  if (issue !== null) {
    showError(issue.message);
    openAssistantSettings(issue.message, issue.field);
    return;
  }
  const selected = selectedModel(settings);
  if (selected === null) {
    showError("请选择在线模型。");
    openAssistantSettings("请选择在线模型。");
    return;
  }
  const imagePreset = selectedImagePreset(settings);
  if (imagePreset === null) {
    showError("请选择图像模型。");
    openAssistantSettings("请选择图像模型。", el.assistantImageModel);
    return;
  }
  if (content !== "" && !selected.model.input.includes("text")) {
    showError("当前在线模型未启用文本输入，请只发送图片或视频。");
    el.aiDrawInput.focus();
    return;
  }

  const candidateMedia = candidates.slice();
  const candidateImages = candidateMedia.filter((item) => candidateKind(item) === "image");
  let media = [];
  try {
    media = await Promise.all(candidateMedia.map(async (item) => ({
      mime: item.file.type,
      data: await blobToBase64(item.file),
    })));
  } catch (error) {
    showError(error.message);
    return;
  }

  clearError();
  const previousMessages = messages.slice(-40).map((item) => ({
    role: item.role,
    content: historyText(item) || (item.role === "assistant" ? "已生成提示词。" : item.content),
  }));
  messages.push({ role: "user", content, media: candidateMedia });
  persistChat();
  candidates = [];
  renderCandidates();
  renderContext();
  el.aiDrawInput.value = "";
  el.aiDrawInput.style.height = "";
  streaming = { reply: "", reasoning: "", mediaFallback: false, webStatus: null, readStatus: null };
  busy = true;
  el.aiDrawSend.disabled = true;
  el.aiDrawSend.textContent = "…";
  el.aiDrawSend.title = "正在生成";
  el.aiDrawSend.setAttribute("aria-label", "正在生成");
  renderChat();
  setStatus("AI 正在生成", "提示词与绘图参数会逐步显示");

  let finished = false;
  let autoResult = null;
  try {
    const loras = state.loras
      .filter((item) => typeof item.trigger === "string" && item.trigger !== "")
      .map((item) => ({ label: item.label, trigger: item.trigger }));
    await postEventStream("/api/assistant/draw/stream", {
      onlineModelId: settings.onlineModelId,
      style: settings.style,
      web: settings.web,
      read: settings.read,
      description: content,
      history: previousMessages,
      media,
      loras,
      context: {
        mode: MODES[state.mode].label,
        width: Number(el.width.value),
        height: Number(el.height.value),
        referenceCount: state.references.length,
        prompt: el.prompt.value.trim(),
        negativePrompt: el.negativePrompt.value.trim(),
      },
    }, (event, data) => {
      if (event === "meta") {
        if (data.context !== undefined) {
          updateContextUsage(data.context);
        }
        if (data.mediaFallback === true && streaming !== null) {
          streaming.mediaFallback = true;
          renderContext();
          updateStreaming();
        }
        return;
      }
      if (event === "field") {
        if (streaming === null) {
          return;
        }
        if (data.field === "reply" && typeof data.value === "string") {
          streaming.reply = data.value;
          if (data.value !== "") {
            streaming.webStatus = null;
            streaming.readStatus = null;
          }
        }
        updateStreaming();
        return;
      }
      if (event === "reasoning") {
        if (streaming !== null && typeof data.value === "string") {
          streaming.reasoning = data.value;
          updateStreaming();
        }
        return;
      }
      if (event === "read") {
        if (streaming !== null) {
          if (data.phase === "running") {
            streaming.readStatus = `正在读取：${data.path ?? ""}`;
          } else if (data.phase === "done") {
            streaming.readStatus = `已读取：${data.path ?? ""}`;
          } else if (data.phase === "error") {
            streaming.readStatus = `读取失败：${data.message ?? ""}`;
          }
          updateStreaming();
        }
        return;
      }
      if (event === "web") {
        if (streaming !== null) {
          if (data.phase === "running") {
            streaming.webStatus = data.type === "search"
              ? `正在搜索：${data.query ?? ""}`
              : `正在读取：${data.url ?? ""}`;
          } else if (data.phase === "done") {
            streaming.webStatus = data.type === "search"
              ? `已搜索：${data.query ?? ""}`
              : `已读取：${data.title || data.url || ""}`;
          } else if (data.phase === "error") {
            streaming.webStatus = `联网失败：${data.message ?? ""}`;
          }
          updateStreaming();
        }
        return;
      }
      if (event === "done") {
        const result = data;
        result.candidateImages = candidateImages;
        result.candidateCount = candidateImages.length;
        result.candidateMedia = candidateMedia;
        if (result.mediaFallback) {
          renderContext();
        }
        messages.push({
          role: "assistant",
          content: result.reply || "已生成提示词。",
          result,
        });
        persistChat();
        streaming = null;
        streamNodes = null;
        finished = true;
        renderChat();
        if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
          autoResult = result;
        }
        setStatus("AI 帮画已准备", result.reply || "提示词与图像参数已就绪");
      }
    });
    if (!finished) {
      throw new Error("助手响应流已结束，但没有收到完整结果");
    }
    if (autoResult !== null) {
      const calls = Array.isArray(autoResult.toolCalls) ? autoResult.toolCalls : [];
      const write = calls.find((call) => call.name === "write_prompt");
      if (write !== undefined) {
        applyToolCall(autoResult, write, { generate: false, close: false });
        renderChat();
      }
      const generate = calls.find((call) => call.name === "generate_image");
      if (generate !== undefined && assistantSettings().toolMode === "auto") {
        applyToolCall(autoResult, generate, { generate: true, close: true });
      }
    }
  } catch (error) {
    streaming = null;
    streamNodes = null;
    showError(error.message);
    messages.push({ role: "assistant", content: `生成失败：${error.message}` });
    persistChat();
    renderChat();
    setStatus("AI 帮画失败", error.message);
  } finally {
    busy = false;
    el.aiDrawSend.disabled = false;
    el.aiDrawSend.textContent = "↑";
    el.aiDrawSend.title = "发送";
    el.aiDrawSend.setAttribute("aria-label", "发送");
    if (streaming !== null) {
      streaming = null;
      renderChat();
    }
  }
}

export function openAiDraw() {
  previousFocus = document.activeElement;
  clearError();
  renderCandidates();
  renderContext();
  refreshConfig();
  renderChat();
  el.aiDrawOverlay.hidden = false;
  if (!coarsePointer.matches) {
    el.aiDrawInput.focus();
  }
  void loadOnlineOptions().then(refreshConfig).catch((error) => showError(error.message));
}

export function closeAiDraw() {
  if (el.aiDrawOverlay.hidden) {
    return;
  }
  el.aiDrawOverlay.hidden = true;
  clearError();
  if (previousFocus !== null && previousFocus.isConnected) {
    previousFocus.focus();
  }
  previousFocus = null;
}

function revokeMessageMedia() {
  for (const item of messages) {
    if (!Array.isArray(item.media)) {
      continue;
    }
    for (const media of item.media) {
      URL.revokeObjectURL(media.url);
    }
  }
}

function resetChat() {
  if (busy) {
    return;
  }
  revokeMessageMedia();
  messages = [];
  removeStored(CHAT_KEY);
  updateContextUsage(null);
  streaming = null;
  streamNodes = null;
  clearCandidates();
  el.aiDrawInput.value = "";
  el.aiDrawInput.style.height = "";
  clearError();
  renderContext();
  refreshConfig();
  renderChat();
  if (!coarsePointer.matches) {
    el.aiDrawInput.focus();
  }
}

export function startAiDraw() {
  restoreChat();
  el.aiDrawOpen.addEventListener("click", openAiDraw);
  el.aiDrawClose.addEventListener("click", closeAiDraw);
  el.aiDrawReset.addEventListener("click", resetChat);
  el.aiDrawSettings.addEventListener("click", () => {
    openAssistantSettings();
  });
  stylePicker = createPicker({
    root: el.aiDrawStylePicker,
    trigger: el.aiDrawStyleToggle,
    value: el.aiDrawStyleValue,
    panel: el.aiDrawStylePanel,
    emptyLabel: "自动",
    onChange: (style) => {
      updateAssistantStyle(style);
    },
  });
  stylePicker.setOptions(STYLE_OPTIONS, assistantSettings().style);
  imagePicker = createPicker({
    root: el.aiDrawImagePicker,
    trigger: el.aiDrawImageToggle,
    value: el.aiDrawImageValue,
    panel: el.aiDrawImagePanel,
    emptyLabel: "选择图像模型",
    onChange: (presetId) => {
      updateAssistantImageModel(presetId);
      applyImagePreset(selectedImagePreset());
      renderContext();
    },
  });
  renderImageModelOptions();
  el.aiDrawLibrary.addEventListener("click", openAssistantLibrary);
  el.aiDrawAttach.addEventListener("click", () => {
    el.aiDrawMedia.click();
  });
  el.aiDrawMedia.addEventListener("change", () => {
    const files = Array.from(el.aiDrawMedia.files ?? []);
    if (files.length > 0) {
      addCandidates(files);
    }
    el.aiDrawMedia.value = "";
  });
  el.aiDrawOverlay.addEventListener("click", (event) => {
    if (event.target === el.aiDrawOverlay) {
      closeAiDraw();
    }
  });
  el.aiDrawForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });
  el.aiDrawInput.addEventListener("input", () => {
    el.aiDrawInput.style.height = "auto";
    el.aiDrawInput.style.height = `${Math.min(el.aiDrawInput.scrollHeight, 150)}px`;
  });
  el.aiDrawInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  });
  document.addEventListener("assistant-settings-changed", refreshConfig);
  document.addEventListener("online-options-changed", refreshConfig);
  document.addEventListener("catalog-updated", refreshConfig);
  document.addEventListener("model-selected", renderContext);
}
