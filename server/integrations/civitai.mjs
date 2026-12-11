// Civitai 公共接口层：主机择优、令牌转发、图片代理与文本清洗。
//
// 模型站点与 LoRA 站点共享同一套主机缓存与请求策略。带令牌且未允许镜像时，
// 请求只发往 civitai.com；允许镜像或没有令牌时按最近可用主机重试。

import { sleep } from "../core/util.mjs";

const API_HOSTS = process.env.CIVITAI_HOST
  ? [process.env.CIVITAI_HOST, "civitai.red", "civitai.com"].filter((host, index, list) => list.indexOf(host) === index)
  : ["civitai.red", "civitai.com"];
const API_PREFIX = "/api/v1";
const REQUEST_TIMEOUT_MS = 12000;
const HOST_CACHE_MS = 300000;
const IMAGE_PROXY = "https://images.weserv.nl/";

export const PAGE_SIZE = 12;
export const SORT_VALUES = new Set(["Highest Rated", "Most Downloaded", "Newest"]);
export const CONTENT_VALUES = new Set(["all", "sfw", "nsfw"]);
export const PERIOD_VALUES = new Set(["AllTime", "Year", "Month", "Week", "Day"]);
export const TRUSTED_DOWNLOAD_HOSTS = new Set(["civitai.com", "civitai.red"]);

let activeHost = null;
let activeHostAt = 0;

function hostOrder() {
  if (activeHost !== null && Date.now() - activeHostAt < HOST_CACHE_MS) {
    return [activeHost, ...API_HOSTS.filter((host) => host !== activeHost)];
  }
  return API_HOSTS;
}

function errorDetail(text) {
  const raw = text.slice(0, 300);
  try {
    const parsed = JSON.parse(text);
    return parsed.message ?? parsed.error ?? raw;
  } catch {
    return raw;
  }
}

// 最近一次成功的主机，没有成功记录时为 null。
export function activeApiHost() {
  return activeHost;
}

// 页面链接与下载使用的主机：优先最近成功的主机，否则使用默认首选。
export function apiHost() {
  return activeHost ?? API_HOSTS[0];
}

export async function apiJson(route, { token = "", allowMirror = false } = {}) {
  const hosts = token !== "" && !allowMirror ? ["civitai.com"] : hostOrder();
  let lastError = null;
  for (const host of hosts) {
    const headers = {
      Accept: "application/json",
      "User-Agent": "igpu-draw/1.0",
    };
    if (token !== "") {
      headers.Authorization = `Bearer ${token}`;
    }
    try {
      const response = await fetch(`https://${host}${API_PREFIX}${route}`, {
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) {
        lastError = new Error(`Civitai 返回 ${response.status}：${errorDetail(text)}`);
        if (response.status === 400 || response.status === 404) {
          break;
        }
        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("retry-after") ?? "");
          if (Number.isFinite(retryAfter) && retryAfter > 0) {
            await sleep(Math.min(3, retryAfter) * 1000);
          }
        }
        continue;
      }
      activeHost = host;
      activeHostAt = Date.now();
      return text === "" ? {} : JSON.parse(text);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Civitai 接口失败：${lastError?.message ?? "网络错误"}`);
}

export function proxyImage(url) {
  const proxied = new URL(IMAGE_PROXY);
  proxied.searchParams.set("url", url);
  proxied.searchParams.set("w", "480");
  proxied.searchParams.set("fit", "cover");
  proxied.searchParams.set("output", "webp");
  return proxied.toString();
}

export function previewImages(url, proxy) {
  if (typeof url !== "string" || url === "") {
    return { preview: null, previewFallback: null };
  }
  if (!proxy) {
    return { preview: url, previewFallback: null };
  }
  return { preview: proxyImage(url), previewFallback: url };
}

export function plainText(value) {
  if (typeof value !== "string") {
    return "";
  }
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
