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

export async function getJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(readError(text) ?? `接口返回 ${response.status}`);
  }
  return JSON.parse(text);
}

export async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(readError(text) ?? `接口返回 ${response.status}`);
  }
  return JSON.parse(text);
}