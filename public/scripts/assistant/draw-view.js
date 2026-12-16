// AI 帮画的界面渲染：灵感卡片、消息气泡、工具调用、思考过程与流式状态。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";
import { create } from "../core/ui.js";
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
    create("p", "hint", "直接说白话即可。我会写英文提示词与负向词，并使用你选择的图像模型。"),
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

function toolCard(result, call, hooks) {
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
      if (hooks.applyToolCall(result, call, { generate: call.name === "generate_image", close: true })) {
        renderChat(hooks);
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
  message.append(create("p", "ai-message-reply", result.reply || "已准备好结果。"));
  const calls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
  for (const call of calls) {
    const card = toolCard(result, call, hooks);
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
