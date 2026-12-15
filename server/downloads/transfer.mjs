// 文件传输：Range 续传、SHA-256 校验、磁盘空间检查、镜像测速与暂停/取消。

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { huggingFaceAccessHintForUrl, huggingFaceHeadersForUrl } from "../core/huggingface.mjs";
import { pipeline } from "node:stream/promises";

const MIN_FREE_BYTES = 256 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 30000;
const IDLE_TIMEOUT_MS = 60000;


const PROBE_BYTES = 256 * 1024;
const PROBE_TIMEOUT_MS = 6000;
const PROBE_CACHE_MS = 5 * 60 * 1000;
const endpointSpeeds = new Map();

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

async function probeEndpoint(url, signal) {
  const started = Date.now();
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS);
  const response = await fetch(url, {
    headers: {
      ...huggingFaceHeadersForUrl(url),
      Range: `bytes=0-${PROBE_BYTES - 1}`,
      "Accept-Encoding": "identity",
    },
    redirect: "follow",
    signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
  });
  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    throw new Error(`测速失败：HTTP ${response.status}`);
  }
  if (response.body === null) {
    throw new Error("测速响应没有内容");
  }
  const reader = response.body.getReader();
  let received = 0;
  while (received < PROBE_BYTES) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.length;
    if (received >= PROBE_BYTES) {
      break;
    }
  }
  await reader.cancel().catch(() => {});
  if (received === 0) {
    throw new Error("测速没有收到数据");
  }
  return { bytes: received, speed: received / Math.max(1, Date.now() - started) };
}

async function rankMirrors(urls, ctx) {
  const origins = [...new Set(urls.map(originOf))];
  if (origins.length < 2) {
    return urls;
  }
  const now = Date.now();
  const measured = new Map();
  const probes = [];
  for (const origin of origins) {
    const cached = endpointSpeeds.get(origin);
    if (cached !== undefined && now - cached.at < PROBE_CACHE_MS) {
      measured.set(origin, cached.speed);
      continue;
    }
    const representative = urls.find((url) => originOf(url) === origin);
    probes.push((async () => {
      try {
        const result = await probeEndpoint(representative, ctx.signal);
        measured.set(origin, result.speed);
        endpointSpeeds.set(origin, { at: Date.now(), speed: result.speed });
      } catch (error) {
        if (ctx.cancelled || ctx.paused || error.name === "AbortError") {
          throw error;
        }
        measured.set(origin, 0);
      }
    })());
  }
  if (probes.length > 0) {
    ctx.report({ phase: "测速镜像", detail: `测试 ${probes.length} 个下载源` });
    await Promise.all(probes);
  }
  const ordered = [...urls].sort((left, right) => {
    const difference = (measured.get(originOf(right)) ?? 0) - (measured.get(originOf(left)) ?? 0);
    return difference !== 0 ? difference : urls.indexOf(left) - urls.indexOf(right);
  });
  const fastest = ordered[0] === undefined ? "" : originOf(ordered[0]);
  if (fastest !== "") {
    ctx.report({ phase: "测速镜像", detail: `选择 ${fastest}` });
  }
  return ordered;
}

function abortError() {
  const error = new Error("下载已中止");
  error.name = "AbortError";
  return error;
}

function ensureNotAborted(ctx) {
  if (ctx.signal.aborted || ctx.cancelled || ctx.paused) {
    throw abortError();
  }
}

async function hashExisting(file, hash, ctx) {
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    ensureNotAborted(ctx);
    hash.update(chunk);
    bytes += chunk.length;
    ctx.report({ phase: "校验已下载部分", received: bytes });
  }
  return bytes;
}

export async function ensureDiskSpace(directory, bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return;
  }
  const info = await statfs(directory);
  const free = Number(info.bavail) * Number(info.bsize);
  if (Number.isFinite(free) && free < bytes + MIN_FREE_BYTES) {
    throw new Error(`磁盘空间不足：需要 ${(bytes / 1024 ** 3).toFixed(1)} GiB，剩余 ${(free / 1024 ** 3).toFixed(1)} GiB`);
  }
}

async function ensureSpace(target, remaining) {
  try {
    await ensureDiskSpace(path.dirname(target), remaining);
  } catch (error) {
    if (error.message.startsWith("磁盘空间不足")) {
      throw error;
    }
  }
}

function parseTotal(response, offset) {
  const range = response.headers.get("content-range") ?? "";
  const match = /\/(\d+)\s*$/.exec(range);
  if (match !== null) {
    return Number(match[1]);
  }
  const length = Number(response.headers.get("content-length") ?? 0);
  return Number.isFinite(length) && length > 0 ? offset + length : 0;
}

async function requestHeaders(headers, offset, resume) {
  const result = { ...headers, "Accept-Encoding": "identity" };
  if (offset > 0) {
    result.Range = `bytes=${offset}-`;
    if (typeof resume.etag === "string" && resume.etag !== "") {
      result["If-Range"] = resume.etag;
    } else if (typeof resume.lastModified === "string" && resume.lastModified !== "") {
      result["If-Range"] = resume.lastModified;
    }
  }
  return result;
}

// 下载一个文件到 target，支持 Range 续传、SHA-256 校验与暂停/取消。
// 暂停时保留 .part 文件；取消时删除。
export async function downloadFile(ctx, options) {
  const {
    url,
    target,
    headers = {},
    expectedSha256 = null,
    expectedBytes = 0,
    validate = null,
    beforeFinalize = null,
    allowResume = true,
    reuseExisting = false,
    rejectText = true,
  } = options;
  if (typeof url !== "string" || url === "" || typeof target !== "string" || target === "") {
    throw new Error("下载地址或目标路径为空");
  }
  await mkdir(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  const resume = ctx.store.resume ?? (ctx.store.resume = {});
  ctx.setCleanup(async () => {
    await rm(part, { force: true });
  });
  ensureNotAborted(ctx);

  if (reuseExisting && existsSync(target)) {
    const size = statSync(target).size;
    if (expectedBytes > 0 && size !== expectedBytes) {
      await rm(target, { force: true });
    } else {
      const hash = createHash("sha256");
      ctx.report({ phase: "校验已有文件", received: 0, total: size });
      for await (const chunk of createReadStream(target)) {
        ensureNotAborted(ctx);
        hash.update(chunk);
      }
      const digest = hash.digest("hex");
      if (expectedSha256 === null || digest === expectedSha256.toLowerCase()) {
        ctx.report({ phase: "完成", received: size, total: size });
        return { sha256: digest, bytes: size, reused: true };
      }
      await rm(target, { force: true });
    }
  }

  let offset = allowResume && existsSync(part) ? statSync(part).size : 0;
  if (offset > 0 && expectedBytes > 0 && offset > expectedBytes) {
    await rm(part, { force: true });
    offset = 0;
  }
  let hash = createHash("sha256");
  if (offset > 0) {
    ctx.report({ phase: "校验已下载部分", received: offset, total: expectedBytes || 0 });
    offset = await hashExisting(part, hash, ctx);
  }

  let response;
  let controller = null;
  let onAbort = null;
  let idleTimer = null;
  try {
    let attempts = 0;
    while (true) {
      attempts += 1;
      controller = new AbortController();
      onAbort = () => controller.abort();
      ctx.signal.addEventListener("abort", onAbort, { once: true });
      ensureNotAborted(ctx);
      const request = await requestHeaders({
        ...headers,
        ...huggingFaceHeadersForUrl(url),
      }, offset, resume);
      const connectTimer = setTimeout(() => controller.abort(), CONNECT_TIMEOUT_MS);
      try {
        response = await fetch(url, {
          headers: request,
          redirect: "follow",
          signal: controller.signal,
        });
      } catch (error) {
        if (ctx.cancelled || ctx.paused) {
          throw abortError();
        }
        throw new Error(`无法连接下载地址：${error.message}`);
      } finally {
        clearTimeout(connectTimer);
      }

      if (response.status === 416 && offset > 0) {
        await rm(part, { force: true });
        offset = 0;
        hash = createHash("sha256");
        response.body?.cancel().catch(() => {});
        ctx.signal.removeEventListener("abort", onAbort);
        if (attempts >= 2) {
          throw new Error("下载服务器拒绝了续传请求");
        }
        continue;
      }
      if (offset > 0 && response.status === 200) {
        offset = 0;
        hash = createHash("sha256");
      }
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        let detail = text.slice(0, 300);
        try {
          const parsed = JSON.parse(text);
          detail = parsed.message ?? parsed.error ?? detail;
        } catch {
          // 非 JSON 错误直接使用响应文本。
        }
        throw new Error(`下载失败（${response.status}）：${detail}${huggingFaceAccessHintForUrl(url, response.status)}`);
      }
      if (offset > 0 && response.status !== 206) {
        throw new Error(`下载失败：服务器没有按续传范围返回内容（状态 ${response.status}）`);
      }
      break;
    }

    const contentType = String(response.headers.get("content-type") ?? "").toLowerCase();
    if (rejectText && (contentType.includes("text/html") || contentType.includes("application/json"))) {
      throw new Error(`下载返回了 ${contentType}，不是文件内容`);
    }
    if (response.body === null) {
      throw new Error("下载响应没有文件内容");
    }
    const total = parseTotal(response, offset);
    if (total > 0) {
      ctx.report({ total });
      await ensureSpace(target, total - offset);
    }
    resume.etag = response.headers.get("etag") ?? resume.etag;
    resume.lastModified = response.headers.get("last-modified") ?? resume.lastModified;
    ctx.report({ phase: "下载文件", received: offset, total: total || expectedBytes || 0 });
    ensureNotAborted(ctx);

    const meter = new Transform({
      transform(chunk, encoding, callback) {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS);
        hash.update(chunk);
        offset += chunk.length;
        ctx.report({ received: offset });
        callback(null, chunk);
      },
    });
    idleTimer = setTimeout(() => controller.abort(), IDLE_TIMEOUT_MS);
    try {
      await pipeline(
        Readable.fromWeb(response.body),
        meter,
        createWriteStream(part, { flags: offset > 0 ? "a" : "w" }),
      );
    } catch (error) {
      if (ctx.cancelled) {
        await rm(part, { force: true }).catch(() => {});
      }
      if (ctx.cancelled || ctx.paused) {
        throw abortError();
      }
      if (ctx.signal.aborted) {
        throw new Error("下载连接已中断");
      }
      throw new Error(`下载中断：${error.message}`);
    } finally {
      clearTimeout(idleTimer);
      idleTimer = null;
    }

    const bytes = statSync(part).size;
    if (expectedBytes > 0 && bytes !== expectedBytes) {
      await rm(part, { force: true });
      throw new Error(`文件大小不一致：期望 ${expectedBytes} 字节，实际 ${bytes} 字节`);
    }
    const digest = hash.digest("hex");
    if (expectedSha256 !== null && digest !== expectedSha256.toLowerCase()) {
      await rm(part, { force: true });
      throw new Error("下载文件的 SHA-256 校验不通过");
    }
    if (validate !== null) {
      try {
        await validate(part);
      } catch (error) {
        await rm(part, { force: true });
        throw error;
      }
    }
    if (beforeFinalize !== null) {
      await beforeFinalize(part);
    }
    ensureNotAborted(ctx);
    await rm(target, { force: true }).catch(() => {});
    await rename(part, target);
    ctx.report({ phase: "完成", received: bytes, total: bytes });
    return { sha256: digest, bytes };
  } finally {
    if (onAbort !== null) {
      ctx.signal.removeEventListener("abort", onAbort);
    }
    clearTimeout(idleTimer);
  }
}
// 依次尝试同一文件的候选地址。镜像失败时保留 .part，下一个地址可以继续。
export async function downloadFromMirrors(ctx, options) {
  const urls = [...new Set((Array.isArray(options.urls) ? options.urls : [options.url])
    .filter((url) => typeof url === "string" && url !== ""))];
  if (urls.length === 0) {
    throw new Error("没有可用的下载地址");
  }
  const ordered = await rankMirrors(urls, ctx);
  let lastError = null;
  for (const url of ordered) {
    if (ctx.cancelled || ctx.paused || ctx.signal.aborted) {
      throw abortError();
    }
    try {
      const label = new URL(url).host;
      if (options.detail !== false) {
        ctx.report({ detail: label });
      }
      return await downloadFile(ctx, { ...options, urls: undefined, url });
    } catch (error) {
      if (ctx.cancelled || ctx.paused || error.name === "AbortError") {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError ?? new Error("所有下载地址均不可用");
}
