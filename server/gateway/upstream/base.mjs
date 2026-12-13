// 上游网关的公共工具：地址拼接、错误文本、SSE 解析与超时信号。

export function joinUrl(baseUrl, route) {
  return `${baseUrl.replace(/\/+$/, "")}/${String(route).replace(/^\/+/, "")}`;
}

export function errorDetail(text, status) {
  let detail = String(text ?? "").slice(0, 500);
  try {
    const parsed = JSON.parse(text);
    detail = parsed.error?.message ?? parsed.message ?? parsed.error ?? detail;
  } catch {
    // 非 JSON 响应保留原始片段。
  }
  return `在线接口返回 ${status}：${detail}`;
}

export function timeoutSignal(timeoutMs, signal = null) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === null ? timeout : AbortSignal.any([timeout, signal]);
}

export function jsonHeaders(provider, extra = {}) {
  const headers = { "Content-Type": "application/json", ...extra };
  if (provider.apiKey !== "") {
    headers.Authorization = `Bearer ${provider.apiKey}`;
  }
  return headers;
}

export function dataUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(text);
  if (match === null) {
    return null;
  }
  return { mime: match[1].toLowerCase(), data: match[2] };
}

export function textContent(value) {
  if (typeof value === "string") {
    return value;
  }
  if (!Array.isArray(value)) {
    return "";
  }
  return value
    .filter((part) => typeof part === "string" || part?.type === "text")
    .map((part) => (typeof part === "string" ? part : part.text ?? ""))
    .join("");
}

export async function* sseJson(response) {
  const reader = response.body.getReader();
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
          yield JSON.parse(data);
        } catch {
          // 跳过无法解析的中间事件。
        }
      }
      boundary = /\r?\n\r?\n/.exec(buffer);
    }
  }
}
