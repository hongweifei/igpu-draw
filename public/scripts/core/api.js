// 与本地服务通信的薄封装。

const TIMEOUT_MS = 15 * 60 * 1000;

function readError(text) {
  try {
    const payload = JSON.parse(text);
    return payload.error ?? payload.detail ?? null;
  } catch {
    return text.slice(0, 300) || null;
  }
}

async function requestJson(url, options) {
  const response = await fetch(url, {
    ...options,
    signal: options?.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 && !url.startsWith("/api/auth/")) {
      window.location.reload();
    }
    throw new Error(readError(text) ?? `接口返回 ${response.status}`);
  }
  return JSON.parse(text);
}

export function getJson(url, options = {}) {
  return requestJson(url, options);
}

export function postJson(url, body, options = {}) {
  return requestJson(url, {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: JSON.stringify(body),
  });
}

// 事件流请求：逐条解析服务端发送的 SSE 事件。
export async function postEventStream(url, body, onEvent) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(readError(text) ?? `接口返回 ${response.status}`);
  }
  if (response.body === null) {
    throw new Error("接口没有返回事件流");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const dispatch = (block) => {
    if (block.trim() === "") {
      return;
    }
    let event = "message";
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) {
      return;
    }
    let data;
    try {
      data = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }
    if (event === "error") {
      throw new Error(typeof data.message === "string" ? data.message : "助手返回错误");
    }
    onEvent(event, data);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let boundary = /\r?\n\r?\n/.exec(buffer);
    while (boundary !== null) {
      dispatch(buffer.slice(0, boundary.index));
      buffer = buffer.slice(boundary.index + boundary[0].length);
      boundary = /\r?\n\r?\n/.exec(buffer);
    }
  }
  dispatch(buffer);
}
