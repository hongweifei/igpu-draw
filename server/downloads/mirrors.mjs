// 下载镜像测速：按域名探测首块数据速度，并在缓存期内复用测速结果。
//
// 只有多个镜像源时才排序；取消或暂停时中断测速并保留原始顺序。

import { huggingFaceHeadersForUrl } from "../core/huggingface.mjs";

const PROBE_BYTES = 256 * 1024;
const PROBE_TIMEOUT_MS = 6000;
const PROBE_CACHE_MS = 5 * 60 * 1000;
const endpointSpeeds = new Map();

function formatSpeed(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "";
  }
  const megabytes = bytesPerSecond / 1024 / 1024;
  return megabytes >= 1
    ? `（${megabytes.toFixed(1)} MB/s）`
    : `（${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s）`;
}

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

export async function rankMirrors(urls, ctx) {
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
    ctx.report({ phase: "测速镜像", detail: `选择 ${fastest}${formatSpeed(measured.get(fastest) ?? 0)}` });
  }
  return ordered;
}
