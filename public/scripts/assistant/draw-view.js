// AI 帮画的界面渲染：灵感卡片、消息气泡、工具调用、思考过程与流式状态。

import { el } from "../core/dom.js";
import { currentPreset } from "../core/store.js";
import { create } from "../core/ui.js";
import { actionDetail, actionLabel, STATUS_LABELS } from "./actions/labels.js";
import { drawState, INSPIRATIONS } from "./draw-state.js";
import { assistantConfigured } from "./settings-store.js";

export function updateContextUsage(usage) {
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

export function clearError() {
  el.aiDrawError.hidden = true;
  el.aiDrawError.textContent = "";
}

export function showError(message) {
  el.aiDrawError.textContent = message;
  el.aiDrawError.hidden = false;
}

function greeting() {
  const hour = new Date().getHours();
  const part = hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好";
  return `${part}，今天想画点什么？`;
}

function intro() {
  const box = create("div", "ai-draw-intro");
  box.append(
    create("p", "ai-draw-greeting", greeting()),
    create("p", "hint", "直接说白话即可。我可以写提示词、切换模型与参数、管理 LoRA 和参考图、查找并整理内容库结果，也能直接生成图片。"),
  );
  if (!assistantConfigured()) {
    box.append(
      create("p", "hint", "助手尚未配置。先在右上角选择助手模型与图像模型，保存后就能开始对话。"),
    );
  }
  const cards = create("div", "ai-draw-cards");
  const set = INSPIRATIONS[drawState.inspirationIndex % INSPIRATIONS.length];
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
    drawState.inspirationIndex += 1;
    renderChat(undefined);
  });
  box.append(cards, refresh);
  return box;
}

function actionCard(result, action, hooks) {
  if (action === null || typeof action !== "object" || typeof action.name !== "string") {
    return null;
  }
  const execution = action.execution;
  const status = execution?.status;
  const box = create("div", `ai-tool-call${typeof status === "string" ? ` is-${status}` : ""}`);
  const head = create("div", "ai-tool-call-head");
  const statusText = typeof status === "string" && STATUS_LABELS[status] !== undefined
    ? STATUS_LABELS[status]
    : action.error ? "失败" : "等待执行";
  head.append(
    create("span", "ai-tool-call-badge", "操作"),
    create("strong", "", actionLabel(action)),
    create("span", "ai-tool-call-status", statusText),
  );
  box.append(head);
  const detail = actionDetail(action);
  if (detail !== "") {
    box.append(create("span", "ai-tool-call-detail", detail));
  }
  const args = action.arguments ?? {};
  if (action.name === "generate_image" || action.name === "write_prompt") {
    const chips = [];
    const preset = currentPreset();
    if (preset !== null) {
      chips.push(create("span", "ai-message-model", `模型 · ${preset.label}`));
    }
    if (result.mediaFallback) {
      chips.push(create("span", "ai-message-model is-warning", "附件未发送 · 模型不支持"));
    } else if (result.candidateCount > 0 && args.use_images === true) {
      chips.push(create("span", "ai-message-model", "已参考候选图片"));
    }
    if (Array.isArray(args.reference_indices) && args.reference_indices.length > 0) {
      chips.push(create("span", "ai-message-model", `候选参考图 ${args.reference_indices.length} 张`));
    }
    if (chips.length > 0) {
      const row = create("div", "ai-message-chips");
      row.append(...chips);
      box.append(row);
    }
    if (typeof args.prompt === "string" && args.prompt.trim() !== "") {
      box.append(create("pre", "ai-message-prompt", args.prompt));
    }
    if (typeof args.negative_prompt === "string" && args.negative_prompt.trim() !== "") {
      const negative = create("details", "ai-message-negative");
      negative.append(
        create("summary", "", "负向词"),
        create("p", "", args.negative_prompt),
      );
      box.append(negative);
    }
  }
  if (execution !== undefined && typeof execution.message === "string" && execution.message !== "") {
    box.append(create("p", "ai-action-message", execution.message));
  }
  if (execution !== undefined && Array.isArray(execution.details) && execution.details.length > 0) {
    const list = create("ul", "ai-action-details");
    for (const item of execution.details) {
      list.append(create("li", "", item));
    }
    box.append(list);
  }
  if (status === "awaiting") {
    const buttons = create("div", "ai-action-buttons");
    const confirm = create(
      "button",
      execution?.danger === true ? "primary small ai-action-confirm is-danger" : "primary small ai-action-confirm",
      execution?.confirmLabel ?? "确认",
    );
    confirm.type = "button";
    confirm.addEventListener("click", () => {
      if (typeof hooks?.confirmAction === "function") {
        void hooks.confirmAction(result, action);
      }
    });
    const cancel = create("button", "ghost small", execution?.cancelLabel ?? "取消");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      if (typeof hooks?.cancelAction === "function") {
        void hooks.cancelAction(result, action);
      }
    });
    buttons.append(confirm, cancel);
    box.append(buttons);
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

function libraryDetails(librarySteps) {
  if (!Array.isArray(librarySteps) || librarySteps.length === 0) {
    return null;
  }
  const details = create("details", "ai-message-web");
  details.append(create("summary", "", "内容库查询"));
  for (const step of librarySteps) {
    const block = create("div", "ai-web-step");
    const query = typeof step.query === "string" && step.query !== "" ? `：${step.query}` : "";
    block.append(create("strong", "", `查询${query}`));
    if (typeof step.error === "string" && step.error !== "") {
      block.append(create("p", "ai-web-error", step.error));
    } else {
      block.append(create("span", "hint", `匹配 ${Number(step.total) || 0} 条`));
    }
    details.append(block);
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

function resultBubble(result, hooks) {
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
  const library = libraryDetails(result.librarySteps);
  if (library !== null) {
    message.append(library);
  }
  message.append(create("p", "ai-message-reply", result.reply || "已准备好结果。"));
  const actions = Array.isArray(result.actions) ? result.actions : [];
  for (const action of actions) {
    const card = actionCard(result, action, hooks);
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

export function updateStreaming() {
  const nodes = drawState.streamNodes;
  const streaming = drawState.streaming;
  if (nodes === null || streaming === null) {
    return;
  }
  const hasReply = streaming.reply !== "";
  const hasReasoning = streaming.reasoning !== "";
  nodes.spinner.hidden = hasReply;
  nodes.reply.textContent = hasReply ? streaming.reply : "正在理解画面…";
  if (nodes.thinking !== null) {
    nodes.thinking.hidden = !hasReasoning;
    if (hasReasoning) {
      nodes.thinking.open = !hasReply;
      nodes.thinkingText.textContent = streaming.reasoning;
    }
  }
  nodes.status.textContent = streaming.webStatus
    ?? streaming.readStatus
    ?? streaming.libraryStatus
    ?? (streaming.mediaFallback
      ? "附件未发送，正在改用文字…"
      : hasReasoning && !hasReply
        ? "正在思考…"
        : "正在处理…");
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
  drawState.streamNodes = { spinner, thinking, thinkingText, reply, status };
  updateStreaming();
  return message;
}

export function renderChat(hooks) {
  el.aiDrawChat.replaceChildren();
  drawState.streamNodes = null;
  if (drawState.messages.length === 0 && drawState.streaming === null) {
    el.aiDrawChat.append(intro());
    return;
  }
  for (const item of drawState.messages) {
    if (item.role === "user") {
      el.aiDrawChat.append(userBubble(item));
    } else if (item.role === "assistant" && item.result !== undefined) {
      el.aiDrawChat.append(resultBubble(item.result, hooks));
    } else {
      el.aiDrawChat.append(create("div", "ai-message assistant", item.content));
    }
  }
  if (drawState.streaming !== null) {
    el.aiDrawChat.append(streamingBubble());
  }
  el.aiDrawChat.scrollTop = el.aiDrawChat.scrollHeight;
}
