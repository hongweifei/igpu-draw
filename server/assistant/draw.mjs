// AI 帮画：使用统一在线模型配置中选定的模型调用 OpenAI 兼容接口。
//
// 供应商地址、API Key 与输入输出能力来自模型管理；浏览器只保存模型选择
// 与提示词格式。服务端信息工具在工具循环内执行，客户端动作随 done 返回，
// 由前端按顺序校验并执行。

import { cleanMedia, formatDataUrl, mediaKind } from "../core/media.mjs";
import { openChatStream } from "../gateway/upstream/index.mjs";
import { onlineModel } from "../models/online.mjs";
import { fitHistory } from "./context.mjs";
import { buildSystemPrompt, cleanSnapshot } from "./prompt.mjs";
import {
  allTools,
  collectClientActions,
  collectToolPart,
  executeServerTool,
  isServerTool,
  mergeActions,
  rawToolCalls,
  toolContentLimit,
} from "./tools/index.mjs";

const CHAT_TIMEOUT_MS = 240000;
const MAX_WEB_ROUNDS = 4;
const MAX_WEB_CALLS = 6;
const MAX_READ_ROUNDS = 4;
const MAX_READ_CALLS = 8;
const MAX_LIBRARY_ROUNDS = 4;
const MAX_LIBRARY_CALLS = 6;
const MAX_DESCRIPTION = 6000;
const MAX_MEDIA = 10;
const MAX_REFERENCES = 10;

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
    const url = formatDataUrl(item.mime, item.data);
    if (mediaKind(item) === "video") {
      content.push({ type: "video_url", video_url: { url } });
    } else {
      content.push({ type: "image_url", image_url: { url } });
    }
  }
  return content;
}

const MAX_HISTORY = 40;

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

function mediaErrorMessage(message) {
  return /(not support|unsupported|does not support|invalid.*(content|type|image|video|media|attachment)|unknown.*(content|type)|vision|multimodal|image_url|video_url)/i.test(message);
}

function buildDrawMessages(history, description, media, input) {
  return [
    ...history.map((item) => ({ role: item.role, content: item.content })),
    { role: "user", content: buildUserContent(description, media, input) },
  ];
}

async function openDrawStream(provider, model, history, description, initialMedia, input, snapshot, style, webEnabled, readEnabled, signal) {
  const expectedMedia = acceptedMedia(initialMedia, input).length;
  let media = acceptedMedia(initialMedia, input);
  let mediaFallback = false;
  let contextUsage = null;
  let system = "";
  let messages = [];
  const tools = allTools(webEnabled, readEnabled);
  const request = async () => {
    system = buildSystemPrompt({
      snapshot,
      media: mediaCounts(media),
      expectedMedia,
      input,
      style,
      webEnabled,
      readEnabled,
    });
    const fitted = fitHistory({
      history,
      system,
      description,
      mediaCount: media.length,
      model,
    });
    if (fitted.usage.overBudget) {
      throw new Error("在线模型的上下文窗口不足以容纳助手提示词，请在在线模型配置中调大上下文窗口");
    }
    contextUsage = fitted.usage;
    messages = [
      { role: "system", content: system },
      ...buildDrawMessages(fitted.history, description, media, input),
    ];
    return openChatStream(provider, model, {
      messages,
      tools,
      toolChoice: "auto",
      temperature: 0.65,
      maxTokens: 1200,
      signal,
    });
  };
  let stream;
  try {
    stream = await request();
  } catch (error) {
    if (media.length === 0 || !mediaErrorMessage(error.message)) {
      throw error;
    }
    mediaFallback = true;
    media = [];
    stream = await request();
  }
  return { stream, media, mediaFallback, context: contextUsage, system, messages, tools };
}

async function requestFollowup(provider, model, messages, tools, signal) {
  return openChatStream(provider, model, {
    messages,
    tools,
    toolChoice: "auto",
    temperature: 0.65,
    maxTokens: 1200,
    signal,
  });
}

async function readUpstreamEvents(stream, onContent, onToolCall, onReasoning) {
  for await (const event of stream) {
    if (event.type === "text") {
      onContent(event.text);
    } else if (event.type === "reasoning") {
      onReasoning(event.text);
    } else if (event.type === "tool") {
      onToolCall({
        index: event.index,
        id: event.id,
        function: { name: event.name, arguments: event.arguments },
      });
    } else if (event.type === "end") {
      return;
    }
  }
}

function isWebName(name) {
  return name === "web_search" || name === "fetch_url";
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
  const input = inputFor(resolved.model);
  const description = typeof payload.description === "string"
    ? payload.description.trim().slice(0, MAX_DESCRIPTION)
    : "";
  const media = cleanMedia(payload.media, MAX_MEDIA);
  if (description === "" && media.length === 0) {
    throw new Error("请说明你想画的内容或添加附件");
  }
  const snapshot = cleanSnapshot(payload.context);
  snapshot.references.count = Math.min(MAX_REFERENCES, snapshot.references.count);
  const history = cleanHistory(payload.history);
  const style = ["auto", "tags", "natural"].includes(payload.style) ? payload.style : "auto";
  const webEnabled = payload.web !== false;
  const readEnabled = payload.read !== false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  response.on("close", () => controller.abort());
  let upstream;
  let sentMedia;
  let mediaFallback;
  let contextUsage = null;
  let messages = [];
  let tools = [];
  try {
    const opened = await openDrawStream(
      resolved.provider,
      resolved.model,
      history,
      description,
      media,
      input,
      snapshot,
      style,
      webEnabled,
      readEnabled,
      controller.signal,
    );
    upstream = opened.stream;
    sentMedia = opened.media;
    mediaFallback = opened.mediaFallback;
    contextUsage = opened.context;
    messages = opened.messages;
    tools = opened.tools;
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
  let webRounds = 0;
  let webCalls = 0;
  let readRounds = 0;
  let readCalls = 0;
  let libraryRounds = 0;
  let libraryCalls = 0;
  const webSteps = [];
  const readSteps = [];
  const librarySteps = [];
  let actions = [];
  const toolOptions = { webEnabled, readEnabled };
  try {
    while (true) {
      const parts = new Map();
      let roundContent = "";
      await readUpstreamEvents(upstream, (delta) => {
        content += delta;
        roundContent += delta;
        if (content !== lastReply) {
          lastReply = content;
          sendEvent("field", { field: "reply", value: content });
        }
      }, (call) => {
        collectToolPart(parts, call);
      }, (delta) => {
        reasoning += delta;
        if (reasoning !== lastReasoning) {
          lastReasoning = reasoning;
          sendEvent("reasoning", { value: reasoning });
        }
      });

      const calls = rawToolCalls(parts);
      const server = calls.filter((call) => isServerTool(call.name, toolOptions));
      if (server.length === 0) {
        actions = mergeActions(actions, collectClientActions(calls));
        break;
      }
      const client = calls.filter((call) => !isServerTool(call.name, toolOptions));
      const queued = client.length === 0 ? [] : collectClientActions(client);

      const web = server.filter((call) => isWebName(call.name));
      const read = server.filter((call) => call.name === "read");
      const library = server.filter((call) => call.name === "library_search");
      if (web.length > 0 && (webRounds >= MAX_WEB_ROUNDS || webCalls + web.length > MAX_WEB_CALLS)) {
        throw new Error("联网工具调用次数过多，请缩小问题范围");
      }
      if (read.length > 0 && (readRounds >= MAX_READ_ROUNDS || readCalls + read.length > MAX_READ_CALLS)) {
        throw new Error("本地文件读取次数过多，请缩小读取范围");
      }
      if (library.length > 0 && (libraryRounds >= MAX_LIBRARY_ROUNDS || libraryCalls + library.length > MAX_LIBRARY_CALLS)) {
        throw new Error("内容库查询次数过多，请缩小查询范围");
      }
      if (web.length > 0) {
        webRounds += 1;
        webCalls += web.length;
      }
      if (read.length > 0) {
        readRounds += 1;
        readCalls += read.length;
      }
      if (library.length > 0) {
        libraryRounds += 1;
        libraryCalls += library.length;
      }

      messages.push({
        role: "assistant",
        content: roundContent,
        tool_calls: calls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      });
      for (const call of calls) {
        if (!isServerTool(call.name, toolOptions)) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({
              status: "queued",
              message: "该客户端操作已排队，将在最终回复后按顺序执行；不要重复调用同一操作。",
            }),
          });
          continue;
        }
        const result = await executeServerTool(call, sendEvent, resolved.model);
        if (isWebName(call.name)) {
          webSteps.push(result.step);
        } else if (call.name === "read") {
          readSteps.push(result.step);
        } else if (call.name === "library_search") {
          librarySteps.push(result.step);
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result.payload).slice(0, toolContentLimit(resolved.model)),
        });
      }
      if (queued.length > 0) {
        actions = mergeActions(actions, queued);
      }
      upstream = await requestFollowup(resolved.provider, resolved.model, messages, tools, controller.signal);
    }
    if (content.trim() === "" && actions.length === 0) {
      throw new Error("模型没有返回文字或操作");
    }
    sendEvent("done", {
      reply: content.trim().slice(0, 2000),
      ...(reasoning.trim() === "" ? {} : { reasoning: reasoning.trim().slice(0, 4000) }),
      actions,
      webSteps,
      readSteps,
      librarySteps,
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
