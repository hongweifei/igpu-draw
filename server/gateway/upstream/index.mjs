// 上游文本网关：按供应商协议选择适配器。

import { chatCompletion as openaiCompletion, openChatStream as openaiStream } from "./openai.mjs";
import { chatCompletion as anthropicCompletion, openChatStream as anthropicStream } from "./anthropic.mjs";
import { chatCompletion as geminiCompletion, openChatStream as geminiStream } from "./gemini.mjs";

function adapter(protocol) {
  if (protocol === "anthropic") {
    return { completion: anthropicCompletion, stream: anthropicStream };
  }
  if (protocol === "gemini") {
    return { completion: geminiCompletion, stream: geminiStream };
  }
  return { completion: openaiCompletion, stream: openaiStream };
}

export function chatCompletion(provider, model, request) {
  return adapter(provider.protocol).completion(provider, model, request);
}

export function openChatStream(provider, model, request) {
  return adapter(provider.protocol).stream(provider, model, request);
}
