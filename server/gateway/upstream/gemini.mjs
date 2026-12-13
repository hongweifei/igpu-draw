// Google Gemini 上游：把 OpenAI 消息、工具与附件转换为 generateContent 结构。

import { randomUUID } from "node:crypto";
import { dataUrl, errorDetail, sseJson, textContent, timeoutSignal } from "./base.mjs";

const REQUEST_TIMEOUT_MS = 180000;

function apiBase(baseUrl) {
  const url = new URL(baseUrl);
  let path = url.pathname.replace(/\/+$/, "");
  if (!/\/(v1beta|v1alpha|v1)$/.test(path)) {
    path += "/v1beta";
  }
  url.pathname = path;
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

function endpoint(provider, model, stream) {
  const name = model.name.replace(/^models\//, "");
  return `${apiBase(provider.baseUrl)}/models/${encodeURIComponent(name)}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`;
}

function headers(provider) {
  if (provider.apiKey === "") {
    throw new Error("Gemini 供应商需要填写 API Key");
  }
  return {
    "content-type": "application/json",
    "x-goog-api-key": provider.apiKey,
  };
}

function inlineData(value) {
  const item = dataUrl(value);
  if (item === null) {
    throw new Error("Gemini 只接受 data URL 形式的附件输入");
  }
  return {
    inlineData: { mimeType: item.mime, data: item.data },
  };
}

function partsForContent(content) {
  if (typeof content === "string") {
    return content === "" ? [] : [{ text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const parts = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push({ text: part });
      continue;
    }
    if (part?.type === "text") {
      parts.push({ text: part.text ?? "" });
      continue;
    }
    if (part?.type === "image_url" || part?.type === "video_url") {
      parts.push(inlineData(part.image_url?.url ?? part.video_url?.url ?? ""));
    }
  }
  return parts;
}

function toolArgs(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return {};
  }
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function convertMessages(messages) {
  const system = [];
  const contents = [];
  const toolNames = new Map();
  for (const message of messages) {
    if (message.role === "system") {
      const text = textContent(message.content);
      if (text !== "") {
        system.push(text);
      }
      continue;
    }
    if (message.role === "assistant") {
      const parts = partsForContent(message.content);
      for (const call of message.tool_calls ?? []) {
        if (call?.function?.name === undefined) {
          continue;
        }
        if (typeof call.id === "string" && call.id !== "") {
          toolNames.set(call.id, call.function.name);
        }
        parts.push({
          functionCall: {
            name: call.function.name,
            args: toolArgs(call.function.arguments),
          },
        });
      }
      if (parts.length > 0) {
        contents.push({ role: "model", parts });
      }
      continue;
    }
    if (message.role === "tool") {
      const name = toolNames.get(message.tool_call_id) ?? message.name ?? "tool";
      const part = {
        functionResponse: {
          name,
          response: { result: textContent(message.content) },
        },
      };
      const previous = contents[contents.length - 1];
      if (previous !== undefined && previous.role === "user" && previous.parts.every((item) => item.functionResponse !== undefined)) {
        previous.parts.push(part);
      } else {
        contents.push({ role: "user", parts: [part] });
      }
      continue;
    }
    const parts = partsForContent(message.content);
    if (parts.length > 0) {
      contents.push({ role: "user", parts });
    }
  }
  return { system: system.join("\n\n"), contents };
}

function toolConfig(request) {
  if (!Array.isArray(request.tools) || request.tools.length === 0) {
    return null;
  }
  const declarations = request.tools
    .map((tool) => ({
      name: tool.function?.name ?? "",
      description: tool.function?.description ?? "",
      parameters: tool.function?.parameters ?? { type: "object", properties: {} },
    }))
    .filter((tool) => tool.name !== "");
  if (declarations.length === 0) {
    return null;
  }
  const config = { functionCallingConfig: { mode: "AUTO" } };
  if (request.toolChoice === "required") {
    config.functionCallingConfig.mode = "ANY";
  } else if (request.toolChoice === "none") {
    config.functionCallingConfig.mode = "NONE";
  } else if (request.toolChoice !== null && typeof request.toolChoice === "object" && request.toolChoice.function?.name) {
    config.functionCallingConfig.mode = "ANY";
    config.functionCallingConfig.allowedFunctionNames = [request.toolChoice.function.name];
  }
  return { tools: [{ functionDeclarations: declarations }], toolConfig: config };
}

function requestBody(model, request) {
  const converted = convertMessages(request.messages);
  const body = {
    contents: converted.contents,
    generationConfig: {
      maxOutputTokens: request.maxTokens ?? 2000,
    },
  };
  if (Number.isFinite(Number(request.temperature))) {
    body.generationConfig.temperature = Number(request.temperature);
  }
  if (converted.system !== "") {
    body.systemInstruction = { parts: [{ text: converted.system }] };
  }
  const tools = toolConfig(request);
  if (tools !== null) {
    body.tools = tools.tools;
    body.toolConfig = tools.toolConfig;
  }
  return body;
}

function finishReason(value) {
  if (value === "MAX_TOKENS") {
    return "length";
  }
  if (value === "SAFETY" || value === "RECITATION" || value === "BLOCKLIST" || value === "PROHIBITED_CONTENT") {
    return "content_filter";
  }
  return "stop";
}

function partsResult(parts) {
  let text = "";
  let reasoning = "";
  const toolCalls = [];
  for (const part of parts ?? []) {
    if (typeof part.text === "string") {
      if (part.thought === true) {
        reasoning += part.text;
      } else {
        text += part.text;
      }
    }
    if (part.functionCall !== undefined) {
      toolCalls.push({
        id: `call_${randomUUID()}`,
        name: part.functionCall.name ?? "",
        arguments: JSON.stringify(part.functionCall.args ?? {}),
      });
    }
  }
  return { text, reasoning, toolCalls };
}

export async function chatCompletion(provider, model, request) {
  const response = await fetch(endpoint(provider, model, false), {
    method: "POST",
    headers: headers(provider),
    body: JSON.stringify(requestBody(model, request)),
    signal: timeoutSignal(request.timeoutMs ?? REQUEST_TIMEOUT_MS, request.signal ?? null),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(errorDetail(raw, response.status));
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("Gemini 返回的不是 JSON");
  }
  if (payload.promptFeedback?.blockReason !== undefined) {
    throw new Error(`Gemini 拒绝了请求：${payload.promptFeedback.blockReason}`);
  }
  const candidate = payload.candidates?.[0] ?? {};
  return {
    ...partsResult(candidate.content?.parts),
    finishReason: finishReason(candidate.finishReason),
    usage: payload.usageMetadata ?? null,
  };
}

export async function openChatStream(provider, model, request) {
  const response = await fetch(endpoint(provider, model, true), {
    method: "POST",
    headers: headers(provider),
    body: JSON.stringify(requestBody(model, request)),
    signal: timeoutSignal(request.timeoutMs ?? REQUEST_TIMEOUT_MS, request.signal ?? null),
  });
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  return readStream(response);
}

export async function generateImage(provider, model, prompt, media) {
  const parts = [{ text: prompt }];
  for (const item of media) {
    if (item.mime.startsWith("image/")) {
      parts.push({
        inlineData: { mimeType: item.mime, data: item.data },
      });
    }
  }
  const response = await fetch(endpoint(provider, model, false), {
    method: "POST",
    headers: headers(provider),
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
    }),
    signal: timeoutSignal(REQUEST_TIMEOUT_MS, null),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(errorDetail(raw, response.status));
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("Gemini 图片接口返回的不是 JSON");
  }
  if (payload.promptFeedback?.blockReason !== undefined) {
    throw new Error(`Gemini 拒绝了请求：${payload.promptFeedback.blockReason}`);
  }
  for (const candidate of payload.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (part.inlineData?.data) {
        return {
          mime: part.inlineData.mimeType ?? "image/png",
          data: part.inlineData.data,
        };
      }
    }
  }
  const text = (payload.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  throw new Error(text === "" ? "Gemini 图片接口没有返回图片" : `Gemini 没有生成图片：${text.slice(0, 300)}`);
}

async function* readStream(response) {
  let finish = null;
  let usage = null;
  let toolIndex = 0;
  for await (const payload of sseJson(response)) {
    if (payload.promptFeedback?.blockReason !== undefined) {
      throw new Error(`Gemini 拒绝了请求：${payload.promptFeedback.blockReason}`);
    }
    if (payload.usageMetadata !== undefined) {
      usage = payload.usageMetadata;
    }
    const candidate = payload.candidates?.[0] ?? {};
    if (candidate.finishReason !== undefined) {
      finish = candidate.finishReason;
    }
    for (const part of candidate.content?.parts ?? []) {
      if (typeof part.text === "string" && part.text !== "") {
        yield { type: part.thought === true ? "reasoning" : "text", text: part.text };
      }
      if (part.functionCall !== undefined) {
        yield {
          type: "tool",
          index: toolIndex,
          id: `call_${randomUUID()}`,
          name: part.functionCall.name ?? "",
          arguments: JSON.stringify(part.functionCall.args ?? {}),
        };
        toolIndex += 1;
      }
    }
  }
  yield { type: "end", finishReason: finishReason(finish), usage };
}
