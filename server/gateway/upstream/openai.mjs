// OpenAI 兼容上游：文本对话、工具调用与流式增量。

import { reasoningParams, reasoningText, splitContent } from "../../generation/reasoning.mjs";
import { errorDetail, jsonHeaders, joinUrl, sseJson, timeoutSignal } from "./base.mjs";

const REQUEST_TIMEOUT_MS = 180000;

function body(provider, model, request, stream) {
  const payload = {
    model: model.name,
    messages: request.messages,
    temperature: request.temperature ?? 0.7,
    max_tokens: request.maxTokens ?? 2000,
    stream,
    ...reasoningParams(model),
  };
  if (Array.isArray(request.tools) && request.tools.length > 0) {
    payload.tools = request.tools;
    payload.tool_choice = request.toolChoice ?? "auto";
  }
  return payload;
}

function messageResult(message) {
  const parts = splitContent(message.content);
  const reasoning = [
    reasoningText(message.reasoning_content ?? message.reasoning ?? message.reasoning_details ?? message.thinking ?? message.analysis),
    parts.reasoning,
  ].join("");
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map((call) => ({
        id: typeof call.id === "string" ? call.id : "",
        name: typeof call.function?.name === "string" ? call.function.name : "",
        arguments: typeof call.function?.arguments === "string" ? call.function.arguments : "",
      })).filter((call) => call.name !== "")
    : [];
  return {
    text: parts.text,
    reasoning,
    toolCalls,
    finishReason: null,
    usage: null,
  };
}

export async function chatCompletion(provider, model, request) {
  const response = await fetch(joinUrl(provider.baseUrl, "chat/completions"), {
    method: "POST",
    headers: jsonHeaders(provider),
    body: JSON.stringify(body(provider, model, request, false)),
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
    throw new Error("文本接口返回的不是 JSON");
  }
  const choice = payload.choices?.[0] ?? {};
  const result = messageResult(choice.message ?? {});
  result.finishReason = choice.finish_reason ?? null;
  result.usage = payload.usage ?? null;
  return result;
}

export async function openChatStream(provider, model, request) {
  const response = await fetch(joinUrl(provider.baseUrl, "chat/completions"), {
    method: "POST",
    headers: jsonHeaders(provider),
    body: JSON.stringify(body(provider, model, request, true)),
    signal: timeoutSignal(request.timeoutMs ?? REQUEST_TIMEOUT_MS, request.signal ?? null),
  });
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  return readStream(response);
}

async function* readStream(response) {
  let finishReason = null;
  let usage = null;
  for await (const payload of sseJson(response)) {
    if (payload.usage !== undefined) {
      usage = payload.usage;
    }
    const choice = payload.choices?.[0] ?? {};
    if (typeof choice.finish_reason === "string") {
      finishReason = choice.finish_reason;
    }
    const delta = choice.delta ?? {};
    const parts = splitContent(delta.content);
    if (parts.text !== "") {
      yield { type: "text", text: parts.text };
    }
    const reasoning = [
      reasoningText(delta.reasoning_content ?? delta.reasoning ?? delta.reasoning_details ?? delta.thinking ?? delta.analysis),
      parts.reasoning,
    ].join("");
    if (reasoning !== "") {
      yield { type: "reasoning", text: reasoning };
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const [position, call] of delta.tool_calls.entries()) {
        yield {
          type: "tool",
          index: Number.isInteger(call.index) ? call.index : position,
          id: typeof call.id === "string" ? call.id : "",
          name: typeof call.function?.name === "string" ? call.function.name : "",
          arguments: typeof call.function?.arguments === "string" ? call.function.arguments : "",
        };
      }
    }
  }
  yield { type: "end", finishReason, usage };
}
