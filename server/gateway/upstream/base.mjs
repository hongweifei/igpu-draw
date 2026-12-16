// 上游网关的公共工具：地址拼接、错误文本、请求发送、SSE 解析与超时信号。

export const DEFAULT_TIMEOUT_MS = 180000;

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

export async function fetchUpstream(url, { headers, body, signal }) {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  return response;
}

export async function postJsonEndpoint(url, options, label) {
  const response = await fetchUpstream(url, options);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}返回的不是 JSON`);
  }
}

export function parseToolArguments(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return {};
  }
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function jsonHeaders(provider, extra = {}) {
  const headers = { "Content-Type": "application/json", ...extra };
  if (provider.apiKey !== "") {
    headers.Authorization = `Bearer ${provider.apiKey}`;
  }
  return headers;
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
