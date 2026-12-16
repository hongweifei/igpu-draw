// 小型 GitHub 文本读取：按配置镜像优先尝试并缓存失效源，最后回退官方地址。

import { expandGithubUrls } from "../core/github.mjs";

const failedUntil = new Map();
const FAILURE_CACHE_MS = 60 * 1000;

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

function orderedUrls(url) {
  const urls = expandGithubUrls([url]);
  if (urls.length <= 1) {
    return urls;
  }
  const canonical = urls[0];
  const mirrors = urls.slice(1);
  const now = Date.now();
  const ordered = [
    ...mirrors.filter((candidate) => (failedUntil.get(originOf(candidate)) ?? 0) <= now),
    canonical,
    ...mirrors.filter((candidate) => (failedUntil.get(originOf(candidate)) ?? 0) > now),
  ];
  return [...new Set(ordered)];
}

export async function fetchTextWithMirrors(url, options = {}) {
  const candidates = orderedUrls(url);
  const timeoutMs = Number(options.timeoutMs) || 30000;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = options.signal === undefined
    ? timeout
    : AbortSignal.any([options.signal, timeout]);
  let lastError = null;
  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate, {
        headers: options.headers ?? { "user-agent": "iGPU Draw" },
        redirect: "follow",
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`下载失败（${response.status}）`);
      }
      const text = await response.text();
      failedUntil.delete(originOf(candidate));
      return text;
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      if (candidate !== candidates[candidates.length - 1]) {
        failedUntil.set(originOf(candidate), Date.now() + FAILURE_CACHE_MS);
      }
      lastError = error;
    }
  }
  throw lastError ?? new Error("所有下载地址均不可用");
}
