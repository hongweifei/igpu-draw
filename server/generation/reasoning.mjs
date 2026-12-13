// 在线文本模型的思考参数与返回内容解析。
//
// OpenAI 兼容接口的思考字段并不统一：OpenAI 使用 reasoning_effort，
// OpenRouter 使用 reasoning 对象，DeepSeek 等模型直接在响应中返回
// reasoning_content。所有路径统一转换成 reasoning 文本。

const EFFORTS = new Set(["low", "medium", "high"]);

export function reasoningParams(model) {
  const effort = model?.reasoning;
  if (!EFFORTS.has(effort)) {
    return {};
  }
  return model.reasoningStyle === "openrouter"
    ? { reasoning: { enabled: true, effort } }
    : { reasoning_effort: effort };
}

export function reasoningText(value) {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part === null || typeof part !== "object") {
          return "";
        }
        return reasoningText(part.text ?? part.content ?? part.summary ?? part.thinking ?? "");
      })
      .join("");
  }
  if (value !== null && typeof value === "object") {
    return reasoningText(value.text ?? value.content ?? value.summary ?? value.thinking ?? "");
  }
  return "";
}

function isReasoningPart(part) {
  const type = typeof part?.type === "string" ? part.type.toLowerCase() : "";
  return type.includes("reasoning") || type.includes("thinking") || type.includes("analysis");
}

export function splitContent(value) {
  if (typeof value === "string") {
    return { text: value, reasoning: "" };
  }
  if (!Array.isArray(value)) {
    return { text: reasoningText(value), reasoning: "" };
  }
  let text = "";
  let reasoning = "";
  for (const part of value) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    if (part === null || typeof part !== "object") {
      continue;
    }
    if (isReasoningPart(part)) {
      reasoning += reasoningText(part);
    } else {
      text += reasoningText(part.text ?? part.content ?? "");
    }
  }
  return { text, reasoning };
}
