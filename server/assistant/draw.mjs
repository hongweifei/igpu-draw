// AI 帮画：使用统一在线模型配置中选定的模型调用 OpenAI 兼容接口。
//
// 供应商地址、API Key 与输入输出能力来自模型管理；浏览器只保存模型选择
// 与提示词格式。

import { onlineModel } from "../models/online.mjs";
import { reasoningParams, reasoningText, splitContent } from "../generation/reasoning.mjs";
import { fitHistory } from "./context.mjs";

const CHAT_TIMEOUT_MS = 120000;
const MAX_DESCRIPTION = 6000;
const MAX_MEDIA = 10;
const MAX_REFERENCES = 10;

function headersFor(settings) {
  const headers = { "Content-Type": "application/json" };
  if (settings.apiKey !== "") {
    headers.Authorization = `Bearer ${settings.apiKey}`;
  }
  return headers;
}

function errorDetail(text, status) {
  let detail = text.slice(0, 400);
  try {
    const parsed = JSON.parse(text);
    detail = parsed.error?.message ?? parsed.message ?? parsed.error ?? detail;
  } catch {
    // 响应不是 JSON 时保留原始片段。
  }
  return `在线接口返回 ${status}：${detail}`;
}

function cleanMedia(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const media = [];
  for (const item of value.slice(0, MAX_MEDIA)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const mime = typeof item.mime === "string" ? item.mime.trim().toLowerCase() : "";
    const data = typeof item.data === "string" ? item.data.trim() : "";
    if (data === "" || (!mime.startsWith("image/") && !mime.startsWith("video/"))) {
      continue;
    }
    media.push({ mime, data });
  }
  return media;
}

function mediaKind(item) {
  return item.mime.startsWith("video/") ? "video" : "image";
}

function inputFor(model) {
  return {
    text: model.input.includes("text"),
    image: model.input.includes("image"),
    video: model.input.includes("video"),
  };
}

function acceptedMedia(media, input) {
  return media.filter((item) => input[mediaKind(item)] === true);
}

function mediaCounts(media) {
  return {
    images: media.filter((item) => mediaKind(item) === "image").length,
    videos: media.filter((item) => mediaKind(item) === "video").length,
  };
}

function buildUserContent(description, media, input) {
  if (media.length === 0) {
    return description;
  }
  const content = [];
  if (input.text) {
    content.push({
      type: "text",
      text: description === "" ? "请理解这些附件，结合文字要求准备绘图" : description,
    });
  }
  for (const item of media) {
    const url = `data:${item.mime};base64,${item.data}`;
    if (mediaKind(item) === "video") {
      content.push({ type: "video_url", video_url: { url } });
    } else {
      content.push({ type: "image_url", image_url: { url } });
    }
  }
  return content;
}

function loraHints(payload) {
  if (!Array.isArray(payload)) {
    return [];
  }
  const hints = [];
  for (const item of payload) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const trigger = typeof item.trigger === "string" ? item.trigger.trim() : "";
    if (trigger === "") {
      continue;
    }
    const label = typeof item.label === "string" && item.label.trim() !== ""
      ? item.label.trim()
      : "LoRA";
    hints.push({ label, trigger });
    if (hints.length === 8) {
      break;
    }
  }
  return hints;
}

// AI 帮画：把本地绘图工具交给模型，由模型决定何时生成或只准备提示词。
const MAX_HISTORY = 40;
const MAX_PRESETS = 80;

function cleanPresets(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const presets = [];
  for (const item of value.slice(0, MAX_PRESETS)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 120) : "";
    const label = typeof item.label === "string" ? item.label.trim().slice(0, 120) : "";
    if (id === "" || label === "") {
      continue;
    }
    presets.push({
      id,
      label,
      note: typeof item.note === "string" ? item.note.trim().slice(0, 180) : "",
      channelLabel: typeof item.channelLabel === "string" ? item.channelLabel.trim().slice(0, 80) : "",
      promptStyleLabel: typeof item.promptStyleLabel === "string" ? item.promptStyleLabel.trim().slice(0, 40) : "",
      referenceLimit: Number.isFinite(Number(item.referenceLimit)) ? Number(item.referenceLimit) : 0,
      mask: item.mask === true,
      steps: Number.isFinite(Number(item.steps)) ? Number(item.steps) : null,
      width: Number.isFinite(Number(item.width)) ? Number(item.width) : null,
      height: Number.isFinite(Number(item.height)) ? Number(item.height) : null,
      modelLabel: typeof item.modelLabel === "string" ? item.modelLabel.trim().slice(0, 120) : "",
      family: typeof item.family === "string" ? item.family.trim().slice(0, 80) : "",
      custom: item.custom === true,
      weightsReady: item.weightsReady !== false,
    });
  }
  return presets;
}

function cleanHistory(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => item !== null && typeof item === "object")
    .map((item) => ({
      role: item.role === "assistant" ? "assistant" : "user",
      content: typeof item.content === "string" ? item.content.trim().slice(0, 4000) : "",
    }))
    .filter((item) => item.content !== "")
    .slice(-MAX_HISTORY);
}

function cleanContext(value) {
  if (typeof value !== "object" || value === null) {
    return {
      mode: "",
      presetId: "",
      width: null,
      height: null,
      referenceCount: 0,
      prompt: "",
      negativePrompt: "",
    };
  }
  return {
    mode: typeof value.mode === "string" ? value.mode.slice(0, 40) : "",
    presetId: typeof value.presetId === "string" ? value.presetId.slice(0, 120) : "",
    width: Number.isFinite(Number(value.width)) ? Number(value.width) : null,
    height: Number.isFinite(Number(value.height)) ? Number(value.height) : null,
    referenceCount: Number.isFinite(Number(value.referenceCount))
      ? Math.max(0, Math.min(MAX_REFERENCES, Number(value.referenceCount)))
      : 0,
    prompt: typeof value.prompt === "string" ? value.prompt.trim().slice(0, 2000) : "",
    negativePrompt: typeof value.negativePrompt === "string" ? value.negativePrompt.trim().slice(0, 1000) : "",
  };
}

function mediaErrorMessage(message) {
  return /(not support|unsupported|does not support|invalid.*(content|type|image|video|media|attachment)|unknown.*(content|type)|vision|multimodal|image_url|video_url)/i.test(message);
}

function buildDrawMessages(history, description, media, input) {
  return [
    ...history.map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: buildUserContent(description, media, input) },
  ];
}

function drawToolSchema(presets, name, description) {
  const presetIds = presets.map((preset) => preset.id);
  const presetProperty = {
    type: "string",
    description: "要使用的模型 preset id，必须来自模型目录；留空表示保持当前模型。",
  };
  if (presetIds.length > 0) {
    presetProperty.enum = presetIds;
  }
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "英文图像提示词，只包含提示词本身。" },
          negative_prompt: { type: "string", description: "英文负向词。" },
          preset_id: presetProperty,
          use_images: { type: "boolean", description: "是否参考了本轮候选图片来写提示词。" },
          reference_indices: {
            type: "array",
            items: { type: "integer" },
            description: "需要加入生成参考图的候选图片序号，从 0 开始。",
          },
          width: { type: "integer", description: "可选输出宽度。" },
          height: { type: "integer", description: "可选输出高度。" },
          count: { type: "integer", description: "可选生成张数。" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
    },
  };
}

function drawTools(presets) {
  return [
    drawToolSchema(
      presets,
      "generate_image",
      "使用本地图像生成器立即绘图。只在用户明确要求画图、生成图片、出图或渲染时调用。",
    ),
    drawToolSchema(
      presets,
      "write_prompt",
      "把提示词、负向词、推荐模型与参考图填入画布，但不启动生成。用于用户只想准备提示词、调整参数或仍在讨论画面的情况。",
    ),
  ];
}

function buildAssistantPrompt({ presets, context, media, expectedMedia, input, loras }) {
  const modelLines = presets.map((preset) => JSON.stringify(preset)).join("\n");
  const current = presets.find((preset) => preset.id === context.presetId) ?? null;
  const lines = [
    "你是 iGPU Draw 的「AI 帮画」助手，负责把用户的创作意图变成可直接使用的英文提示词，并决定何时调用本地绘图工具。",
    "你可以使用两个工具：generate_image 用于立即绘图；write_prompt 只把提示词与参数填入画布，不启动生成。",
    "工具调用规则：",
    "- 用户明确要求画、生成、出图、渲染时，调用 generate_image。",
    "- 用户只想写提示词、讨论构图、调整描述或准备参数时，调用 write_prompt。",
    "- 只是聊天、解释能力或询问使用方法时，不调用工具，直接用中文回复。",
    "- 一次回复最多调用一个工具。不要输出 JSON、工具调用文本或代码块。",
    "- 工具的 prompt 只包含英文提示词，不要中文解释或 Markdown。",
    "- preset_id 只能从模型目录选择；当前模型适合时保持当前模型，没有把握时留空。",
    "- 用户要求改图、继承角色、保持构图或局部重绘时，选择支持参考图的模型，并在 reference_indices 中列出候选图片序号。",
    "- 图片只用于观察风格或氛围时，use_images 为 true，reference_indices 可以为空。",
    `- 提示词格式：${context.styleLabel ?? "自然语言"}。`,
    `- 本轮候选附件：${media.images} 张图片、${media.videos} 个视频。`,
    `- 当前已有生成参考图：${context.referenceCount} 张。`,
    `- 当前在线模型输入支持：${[input.text ? "文本" : "", input.image ? "图片" : "", input.video ? "视频" : ""].filter((item) => item !== "").join("、")}。`,
  ];
  if (expectedMedia > 0 && media.images + media.videos === 0) {
    lines.push("- 本轮附件没有发送给模型，请只根据文字理解需求。");
  }
  if (current !== null) {
    lines.push(`- 当前模型：${current.id}（${current.label}，${current.channelLabel}）。`);
  }
  if (context.mode !== "") {
    lines.push(`- 当前模式：${context.mode}。`);
  }
  if (context.width !== null && context.height !== null) {
    lines.push(`- 当前尺寸：${context.width}×${context.height}。`);
  }
  if (context.prompt !== "") {
    lines.push(`- 当前画布提示词：${context.prompt}`);
  }
  if (context.negativePrompt !== "") {
    lines.push(`- 当前画布负向词：${context.negativePrompt}`);
  }
  if (loras.length > 0) {
    const triggers = loras.map((item) => `${item.label}（触发词：${item.trigger}）`).join("、");
    lines.push(`- 已启用 LoRA：${triggers}。触发词原样写入 prompt。`);
  }
  lines.push("模型目录（每行一个 JSON）：", modelLines === "" ? "（没有可用模型）" : modelLines);
  return lines.join("\n");
}

async function openDrawStream(settings, history, description, initialMedia, input, presets, context, loras, style, signal) {
  const expectedMedia = acceptedMedia(initialMedia, input).length;
  let media = acceptedMedia(initialMedia, input);
  let mediaFallback = false;
  let contextUsage = null;
  const request = async () => {
    const system = buildAssistantPrompt({
      presets,
      context: { ...context, styleLabel: style === "tags" ? "标签式" : "自然语言" },
      media: mediaCounts(media),
      expectedMedia,
      input,
      loras,
    });
    const fitted = fitHistory({
      history,
      system,
      description,
      mediaCount: media.length,
      model: settings,
    });
    if (fitted.usage.overBudget) {
      throw new Error("在线模型的上下文窗口不足以容纳助手提示词，请在在线模型配置中调大上下文窗口");
    }
    contextUsage = fitted.usage;
    return fetch(`${settings.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headersFor(settings),
      body: JSON.stringify({
        model: settings.model,
        messages: [
          { role: "system", content: system },
          ...buildDrawMessages(fitted.history, description, media, input),
        ],
        tools: drawTools(presets),
        tool_choice: "auto",
        temperature: 0.65,
        max_tokens: 1200,
        stream: true,
        ...reasoningParams(settings),
      }),
      signal,
    });
  };
  let upstream = await request();
  if (!upstream.ok) {
    const text = await upstream.text();
    const error = new Error(errorDetail(text, upstream.status));
    if (media.length === 0 || !mediaErrorMessage(error.message)) {
      throw error;
    }
    mediaFallback = true;
    media = [];
    upstream = await request();
    if (!upstream.ok) {
      throw new Error(errorDetail(await upstream.text(), upstream.status));
    }
  }
  return { upstream, media, mediaFallback, context: contextUsage };
}

async function readUpstreamEvents(upstream, onContent, onToolCall, onReasoning) {
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let boundary = /\r?\n\r?\n/.exec(buffer);
    while (boundary !== null) {
      const block = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      if (data === "[DONE]") {
        return;
      }
      if (data !== "") {
        try {
          const payload = JSON.parse(data);
          const delta = payload.choices?.[0]?.delta ?? {};
          const parts = splitContent(delta.content);
          if (parts.text !== "") {
            onContent(parts.text);
          }
          const reasoning = [
            reasoningText(delta.reasoning_content ?? delta.reasoning ?? delta.reasoning_details ?? delta.thinking ?? delta.analysis),
            parts.reasoning,
          ].join("");
          if (reasoning !== "") {
            onReasoning(reasoning);
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const call of delta.tool_calls) {
              onToolCall(call);
            }
          }
        } catch {
          // 忽略无法解析的中间事件。
        }
      }
      boundary = /\r?\n\r?\n/.exec(buffer);
    }
  }
}

function cleanToolCalls(parts, presets, imageCount) {
  const calls = [...parts.values()]
    .sort((left, right) => left.index - right.index)
    .map((part) => {
      if (part.name !== "generate_image" && part.name !== "write_prompt") {
        return null;
      }
      let args;
      try {
        args = JSON.parse(part.arguments === "" ? "{}" : part.arguments);
      } catch {
        return null;
      }
      if (typeof args.prompt !== "string" || args.prompt.trim() === "") {
        return null;
      }
      const negative = args.negative_prompt ?? args.negativePrompt ?? "";
      const requestedPreset = typeof args.preset_id === "string" ? args.preset_id : "";
      const presetId = presets.some((preset) => preset.id === requestedPreset) ? requestedPreset : "";
      const rawIndices = Array.isArray(args.reference_indices) ? args.reference_indices : [];
      const referenceIndices = [...new Set(rawIndices
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item >= 0 && item < imageCount))];
      const width = Number.isFinite(Number(args.width)) ? Math.round(Number(args.width)) : null;
      const height = Number.isFinite(Number(args.height)) ? Math.round(Number(args.height)) : null;
      const count = Number.isFinite(Number(args.count)) ? Math.round(Number(args.count)) : null;
      return {
        name: part.name,
        arguments: {
          prompt: args.prompt.trim(),
          negativePrompt: typeof negative === "string" ? negative.trim() : "",
          presetId,
          useImages: imageCount > 0 && args.use_images === true,
          referenceIndices,
          width: width !== null && width >= 64 && width <= 4096 ? width : null,
          height: height !== null && height >= 64 && height <= 4096 ? height : null,
          count: count !== null && count >= 1 && count <= 8 ? count : null,
        },
      };
    })
    .filter((item) => item !== null);
  return calls.slice(0, 1);
}

export async function streamDrawAssistant(payload, response) {
  const onlineModelId = typeof payload.onlineModelId === "string" ? payload.onlineModelId.trim() : "";
  const resolved = onlineModel(onlineModelId);
  if (resolved === null) {
    throw new Error("请选择在线模型");
  }
  if (!resolved.model.input.includes("text") || !resolved.model.output.includes("text")) {
    throw new Error("AI 帮画需要文本输入与文本输出能力");
  }
  const settings = {
    baseUrl: resolved.provider.baseUrl,
    apiKey: resolved.provider.apiKey,
    model: resolved.model.name,
    reasoning: resolved.model.reasoning,
    reasoningStyle: resolved.model.reasoningStyle,
    contextWindow: resolved.model.contextWindow,
  };
  const input = inputFor(resolved.model);
  const description = typeof payload.description === "string"
    ? payload.description.trim().slice(0, MAX_DESCRIPTION)
    : "";
  const media = cleanMedia(payload.media);
  if (description === "" && media.length === 0) {
    throw new Error("请说明你想画的内容或添加附件");
  }
  const presets = cleanPresets(payload.presets);
  const context = cleanContext(payload.context);
  const loras = loraHints(payload.loras);
  const history = cleanHistory(payload.history);
  const style = payload.style === "tags" ? "tags" : "natural";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  response.on("close", () => controller.abort());
  let upstream;
  let sentMedia;
  let mediaFallback;
  let contextUsage = null;
  try {
    const opened = await openDrawStream(
      settings,
      history,
      description,
      media,
      input,
      presets,
      context,
      loras,
      style,
      controller.signal,
    );
    upstream = opened.upstream;
    sentMedia = opened.media;
    mediaFallback = opened.mediaFallback;
    contextUsage = opened.context;
  } catch (error) {
    clearTimeout(timeout);
    throw error;
  }

  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.flushHeaders?.();
  const sendEvent = (event, data) => {
    if (response.writableEnded || response.destroyed) {
      return;
    }
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const sentCounts = mediaCounts(sentMedia);
  sendEvent("meta", {
    mediaFallback,
    imagesSent: sentCounts.images,
    videosSent: sentCounts.videos,
    context: contextUsage,
  });

  let content = "";
  let lastReply = "";
  let reasoning = "";
  let lastReasoning = "";
  const toolParts = new Map();
  try {
    await readUpstreamEvents(upstream, (delta) => {
      content += delta;
      if (content !== lastReply) {
        lastReply = content;
        sendEvent("field", { field: "reply", value: content });
      }
    }, (call) => {
      const index = Number.isInteger(call.index) ? call.index : 0;
      const existing = toolParts.get(index) ?? {
        index,
        id: "",
        name: "",
        arguments: "",
      };
      if (typeof call.id === "string" && call.id !== "") {
        existing.id = call.id;
      }
      const name = call.function?.name;
      if (typeof name === "string" && name !== "") {
        existing.name = name;
      }
      const args = call.function?.arguments;
      if (typeof args === "string" && args !== "") {
        existing.arguments += args;
      }
      toolParts.set(index, existing);
    }, (delta) => {
      reasoning += delta;
      if (reasoning !== lastReasoning) {
        lastReasoning = reasoning;
        sendEvent("reasoning", { value: reasoning });
      }
    });
    const toolCalls = cleanToolCalls(toolParts, presets, sentCounts.images);
    if (content.trim() === "" && toolCalls.length === 0) {
      throw new Error("模型没有返回文字或工具调用");
    }
    sendEvent("done", {
      reply: content.trim().slice(0, 2000),
      ...(reasoning.trim() === "" ? {} : { reasoning: reasoning.trim().slice(0, 4000) }),
      toolCalls,
      imagesSent: sentCounts.images,
      videosSent: sentCounts.videos,
      mediaFallback,
    });
  } catch (error) {
    if (!response.destroyed) {
      sendEvent("error", { message: error.message });
    }
  } finally {
    clearTimeout(timeout);
    if (!response.writableEnded) {
      response.end();
    }
  }
}
