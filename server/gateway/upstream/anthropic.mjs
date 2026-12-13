// Anthropic Messages 上游：把 OpenAI 消息与工具格式转换为 Anthropic 结构。

import { randomUUID } from "node:crypto";
import { dataUrl, errorDetail, sseJson, textContent, timeoutSignal } from "./base.mjs";

const REQUEST_TIMEOUT_MS = 180000;
const API_VERSION = "2023-06-01";

function messagesUrl(baseUrl) {
  const url = new URL(baseUrl);
  let path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/messages")) {
    return url.toString();
  }
  if (!path.endsWith("/v1")) {
    path += "/v1";
  }
  url.pathname = `${path}/messages`;
  return url.toString();
}

function headers(provider) {
  if (provider.apiKey === "") {
    throw new Error("Anthropic 供应商需要填写 API Key");
  }
  return {
    "content-type": "application/json",
    "x-api-key": provider.apiKey,
    "anthropic-version": API_VERSION,
  };
}

function imageBlock(value) {
  const item = dataUrl(value);
  if (item === null) {
    throw new Error("Anthropic 只接受 data URL 形式的图片输入");
  }
  if (!item.mime.startsWith("image/")) {
    throw new Error("Anthropic 图片输入需要使用图片 MIME 类型");
  }
  return {
    type: "image",
    source: { type: "base64", media_type: item.mime, data: item.data },
  };
}

function contentBlocks(content) {
  if (typeof content === "string") {
    return content === "" ? [] : [{ type: "text", text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const blocks = [];
  for (const part of content) {
    if (typeof part === "string") {
      blocks.push({ type: "text", text: part });
      continue;
    }
    if (part?.type === "text") {
      blocks.push({ type: "text", text: part.text ?? "" });
      continue;
    }
    if (part?.type === "image_url") {
      blocks.push(imageBlock(part.image_url?.url ?? ""));
      continue;
    }
    if (part?.type === "video_url") {
      throw new Error("Anthropic Messages 不接受视频输入");
    }
  }
  return blocks;
}

function toolResultBlock(message) {
  return {
    type: "tool_result",
    tool_use_id: typeof message.tool_call_id === "string" ? message.tool_call_id : "",
    content: textContent(message.content),
  };
}

function toolInput(value) {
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
  const output = [];
  for (const message of messages) {
    const role = message.role;
    if (role === "system") {
      const text = textContent(message.content);
      if (text !== "") {
        system.push(text);
      }
      continue;
    }
    if (role === "tool") {
      const block = toolResultBlock(message);
      const previous = output[output.length - 1];
      if (previous !== undefined && previous.role === "user" && previous.content.every((item) => item.type === "tool_result")) {
        previous.content.push(block);
      } else {
        output.push({ role: "user", content: [block] });
      }
      continue;
    }
    if (role === "assistant") {
      const content = contentBlocks(message.content);
      for (const call of message.tool_calls ?? []) {
        if (call?.function?.name === undefined) {
          continue;
        }
        content.push({
          type: "tool_use",
          id: typeof call.id === "string" && call.id !== "" ? call.id : randomUUID(),
          name: call.function.name,
          input: toolInput(call.function.arguments),
        });
      }
      if (content.length > 0) {
        output.push({ role: "assistant", content });
      }
      continue;
    }
    const content = contentBlocks(message.content);
    if (content.length > 0) {
      output.push({ role: "user", content });
    }
  }
  return { system: system.join("\n\n"), messages: output };
}

function convertTools(tools) {
  return tools.map((tool) => ({
    name: tool.function?.name ?? "",
    description: tool.function?.description ?? "",
    input_schema: tool.function?.parameters ?? { type: "object", properties: {} },
  })).filter((tool) => tool.name !== "");
}

function toolChoice(value) {
  if (value === "required") {
    return { type: "any" };
  }
  if (value !== null && typeof value === "object" && value.function?.name) {
    return { type: "tool", name: value.function.name };
  }
  return undefined;
}

function requestBody(model, request, stream) {
  const converted = convertMessages(request.messages);
  const body = {
    model: model.name,
    max_tokens: request.maxTokens ?? 2000,
    messages: converted.messages,
    stream,
  };
  if (converted.system !== "") {
    body.system = converted.system;
  }
  if (Number.isFinite(Number(request.temperature))) {
    body.temperature = Number(request.temperature);
  }
  if (Array.isArray(request.tools) && request.tools.length > 0 && request.toolChoice !== "none") {
    body.tools = convertTools(request.tools);
    const choice = toolChoice(request.toolChoice);
    if (choice !== undefined) {
      body.tool_choice = choice;
    }
  }
  return body;
}

function finishReason(value) {
  if (value === "tool_use") {
    return "tool_calls";
  }
  return value === "max_tokens" ? "length" : "stop";
}

function resultContent(content) {
  let text = "";
  let reasoning = "";
  const toolCalls = [];
  for (const block of content ?? []) {
    if (block.type === "text") {
      text += block.text ?? "";
    } else if (block.type === "thinking") {
      reasoning += block.thinking ?? "";
    } else if (block.type === "tool_use") {
      toolCalls.push({
        id: block.id ?? "",
        name: block.name ?? "",
        arguments: JSON.stringify(block.input ?? {}),
      });
    }
  }
  return { text, reasoning, toolCalls };
}

export async function chatCompletion(provider, model, request) {
  const response = await fetch(messagesUrl(provider.baseUrl), {
    method: "POST",
    headers: headers(provider),
    body: JSON.stringify(requestBody(model, request, false)),
    signal: timeoutSignal(request.timeoutMs ?? REQUEST_TIMEOUT_MS, request.signal ?? null),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(errorDetail(text, response.status));
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("Anthropic 返回的不是 JSON");
  }
  return {
    ...resultContent(payload.content),
    finishReason: finishReason(payload.stop_reason),
    usage: payload.usage ?? null,
  };
}

export async function openChatStream(provider, model, request) {
  const response = await fetch(messagesUrl(provider.baseUrl), {
    method: "POST",
    headers: headers(provider),
    body: JSON.stringify(requestBody(model, request, true)),
    signal: timeoutSignal(request.timeoutMs ?? REQUEST_TIMEOUT_MS, request.signal ?? null),
  });
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  return readStream(response);
}

async function* readStream(response) {
  const tools = new Map();
  let finish = null;
  let usage = null;
  for await (const payload of sseJson(response)) {
    if (payload.type === "error") {
      throw new Error(payload.error?.message ?? "Anthropic 流式请求失败");
    }
    if (payload.type === "message_start") {
      usage = payload.message?.usage ?? null;
      continue;
    }
    if (payload.type === "content_block_start") {
      const block = payload.content_block ?? {};
      if (block.type === "tool_use") {
        tools.set(payload.index, {
          id: block.id ?? "",
          name: block.name ?? "",
          arguments: "",
        });
      }
      continue;
    }
    if (payload.type === "content_block_delta") {
      const delta = payload.delta ?? {};
      if (delta.type === "text_delta" && delta.text) {
        yield { type: "text", text: delta.text };
      } else if (delta.type === "thinking_delta" && delta.thinking) {
        yield { type: "reasoning", text: delta.thinking };
      } else if (delta.type === "input_json_delta") {
        const call = tools.get(payload.index);
        if (call !== undefined) {
          call.arguments += delta.partial_json ?? "";
        }
      }
      continue;
    }
    if (payload.type === "content_block_stop") {
      const call = tools.get(payload.index);
      if (call !== undefined) {
        tools.delete(payload.index);
        yield {
          type: "tool",
          index: payload.index,
          id: call.id,
          name: call.name,
          arguments: call.arguments,
        };
      }
      continue;
    }
    if (payload.type === "message_delta") {
      finish = payload.delta?.stop_reason ?? finish;
      usage = payload.usage ?? usage;
    }
  }
  yield { type: "end", finishReason: finishReason(finish), usage };
}
