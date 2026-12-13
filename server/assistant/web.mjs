// 助手联网：免费搜索与网页读取。
//
// 搜索优先使用 Firecrawl 的无密钥接口，再回退 Keenable；网页读取在云端
// 抓取失败时回退到本机 HTTP。所有目标地址先经过公网校验，阻止本机与内网。

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { webProviderConfig } from "./web-config.mjs";

const FIRECRAWL_BASE = "https://api.firecrawl.dev";
const KEENABLE_BASE = "https://api.keenable.ai";
const SEARCH_TIMEOUT_MS = 25000;
const FETCH_TIMEOUT_MS = 30000;
const MAX_DOCUMENT_CHARS = 12000;
const MAX_SEARCH_RESULTS = 8;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_LIMIT = 80;
const cache = new Map();

function cached(key) {
  const entry = cache.get(key);
  if (entry === undefined) {
    return null;
  }
  if (entry.expires <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function remember(key, value) {
  if (cache.size >= CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}

function trimText(value, maximum) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

function privateIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts;
  return a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}

function privateIpv6(address) {
  const lower = address.toLowerCase();
  if (lower === "::1" || lower === "::" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
    return true;
  }
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  return mapped !== null && privateIpv4(mapped[1]);
}

function privateAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    return privateIpv4(address);
  }
  if (version === 6) {
    return privateIpv6(address);
  }
  return true;
}

export async function assertPublicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("网址格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("只支持 http 或 https 网页");
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("不能访问本机或内网地址");
  }
  if (isIP(hostname) !== 0) {
    if (privateAddress(hostname)) {
      throw new Error("不能访问本机或内网地址");
    }
    return url;
  }
  let addresses;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new Error(`无法解析网址域名：${hostname}`);
  }
  if (addresses.length === 0 || addresses.every((entry) => privateAddress(entry.address))) {
    throw new Error("不能访问本机或内网地址");
  }
  return url;
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function searchItems(results) {
  return results
    .filter((item) => item !== null && typeof item === "object"
      && typeof item.url === "string" && /^https?:\/\//i.test(item.url))
    .map((item) => ({
      title: trimText(item.title, 240),
      url: item.url,
      snippet: trimText(item.snippet ?? item.description, 700),
      source: item.source ?? hostnameOf(item.url),
    }));
}

async function firecrawlSearch(query, limit, signal, settings) {
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) {
    headers.authorization = `Bearer ${settings.apiKey}`;
  }
  const response = await fetch(`${settings.baseUrl || FIRECRAWL_BASE}/v2/search`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, limit, sources: ["web"], timeout: SEARCH_TIMEOUT_MS }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Firecrawl 搜索失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  return searchItems(Array.isArray(payload.data?.web) ? payload.data.web : []);
}

async function keenableSearch(query, limit, signal, settings) {
  const headers = { "content-type": "application/json", "x-keenable-title": "igpu-draw" };
  if (settings.apiKey) {
    headers["x-api-key"] = settings.apiKey;
  }
  const response = await fetch(`${settings.baseUrl || KEENABLE_BASE}/v1/search/public`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, max_results: limit }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Keenable 搜索失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  return searchItems(Array.isArray(payload.results) ? payload.results : []);
}

async function tavilySearch(query, limit, signal, settings) {
  const response = await fetch(`${settings.baseUrl}/search`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      query,
      max_results: limit,
      search_depth: "basic",
      include_answer: false,
      include_raw_content: false,
    }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Tavily 搜索失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  return searchItems((Array.isArray(payload.results) ? payload.results : []).map((item) => ({
    title: item.title,
    url: item.url,
    snippet: item.content,
  })));
}

async function exaSearch(query, limit, signal, settings) {
  const response = await fetch(`${settings.baseUrl}/search`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": settings.apiKey },
    body: JSON.stringify({
      query,
      numResults: limit,
      type: "auto",
      contents: { text: false, summary: true },
    }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Exa 搜索失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  return searchItems((Array.isArray(payload.results) ? payload.results : []).map((item) => ({
    title: item.title,
    url: item.url,
    snippet: item.summary ?? (Array.isArray(item.highlights) ? item.highlights.join(" ") : ""),
  })));
}

async function searxngSearch(query, limit, signal, settings) {
  const url = new URL("/search", settings.baseUrl);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("safesearch", "0");
  url.searchParams.set("limit", String(limit));
  const headers = { accept: "application/json" };
  if (settings.apiKey) {
    headers.authorization = `Bearer ${settings.apiKey}`;
  }
  const response = await fetch(url, { headers, signal });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`SearXNG 搜索失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  return searchItems((Array.isArray(payload.results) ? payload.results : []).slice(0, limit).map((item) => ({
    title: item.title,
    url: item.url,
    snippet: item.content,
  })));
}

export async function searchWeb(query, requestedLimit) {
  const clean = trimText(query, 300);
  if (clean === "") {
    throw new Error("请填写搜索关键词");
  }
  const limit = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Math.round(Number(requestedLimit) || 5)));
  const key = `search:${limit}:${clean}`;
  const hit = cached(key);
  if (hit !== null) {
    return hit;
  }
  const errors = [];
  for (const [id, engine, run] of [
    ["firecrawl", "Firecrawl", firecrawlSearch],
    ["keenable", "Keenable", keenableSearch],
    ["tavily", "Tavily", tavilySearch],
    ["exa", "Exa", exaSearch],
    ["searxng", "SearXNG", searxngSearch],
  ]) {
    const settings = webProviderConfig(id);
    if (settings === null || !settings.enabled) {
      continue;
    }
    try {
      const results = await run(clean, limit, AbortSignal.timeout(SEARCH_TIMEOUT_MS), settings);
      if (results.length > 0) {
        return remember(key, { query: clean, engine, results });
      }
      errors.push(`${engine} 没有返回结果`);
    } catch (error) {
      errors.push(error.message);
    }
  }
  if (errors.length === 0) {
    throw new Error("没有启用可用的搜索服务，请在助手设置中配置");
  }
  throw new Error(`联网搜索失败：${errors.join("；")}`);
}

function pageLinks(markdown) {
  const links = [];
  for (const match of markdown.matchAll(/\[([^\]]{1,160})\]\((https?:\/\/[^)\s]+)\)/g)) {
    const url = match[2];
    if (!links.some((item) => item.url === url)) {
      links.push({ title: trimText(match[1], 160), url });
    }
    if (links.length >= 20) {
      break;
    }
  }
  return links;
}

async function firecrawlFetch(url, focus, signal, settings) {
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) {
    headers.authorization = `Bearer ${settings.apiKey}`;
  }
  const response = await fetch(`${settings.baseUrl || FIRECRAWL_BASE}/v2/scrape`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      url,
      formats: ["markdown", "links"],
      onlyMainContent: true,
      maxAge: 0,
      storeInCache: false,
      skipTlsVerification: false,
      timeout: FETCH_TIMEOUT_MS,
    }),
    signal,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Firecrawl 读取失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  const data = payload.data ?? {};
  const content = trimText(data.markdown, MAX_DOCUMENT_CHARS);
  if (content === "") {
    throw new Error("Firecrawl 没有返回网页内容");
  }
  return {
    url: data.metadata?.sourceURL ?? url,
    title: trimText(data.metadata?.title, 240),
    content,
    links: Array.isArray(data.links)
      ? data.links.filter((item) => typeof item === "string" && item.startsWith("http")).slice(0, 20).map((item) => ({ title: "", url: item }))
      : pageLinks(content),
    engine: "Firecrawl",
    focus: focus === "" ? null : focus,
  };
}

async function keenableFetch(url, focus, signal, settings) {
  const headers = { "x-keenable-title": "igpu-draw" };
  if (settings.apiKey) {
    headers["x-api-key"] = settings.apiKey;
  }
  const params = new URLSearchParams({ url, max_chars: String(MAX_DOCUMENT_CHARS), live: "true" });
  if (focus !== "") {
    params.set("prompt", trimText(focus, 2000));
  }
  const response = await fetch(`${settings.baseUrl || KEENABLE_BASE}/v1/fetch/public?${params}`, { headers, signal });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Keenable 读取失败：HTTP ${response.status} ${trimText(text, 200)}`);
  }
  const payload = JSON.parse(text);
  const content = trimText(payload.content, MAX_DOCUMENT_CHARS);
  if (content === "") {
    throw new Error("Keenable 没有返回网页内容");
  }
  return {
    url: payload.url ?? url,
    title: trimText(payload.title, 240),
    content,
    links: pageLinks(content),
    engine: "Keenable",
    focus: focus === "" ? null : focus,
  };
}

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (match, code) => String.fromCodePoint(parseInt(code, 16)));
}

function htmlToText(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return {
    title: trimText(decodeEntities(title).replace(/\s+/g, " "), 240),
    text: decodeEntities(text)
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}

async function localFetch(url, signal) {
  let current = new URL(url);
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    await assertPublicUrl(current.toString());
    const response = await fetch(current, {
      redirect: "manual",
      signal,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; iGPU Draw/1.0)",
        accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
      },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (location === null) {
        throw new Error("网页重定向缺少目标地址");
      }
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) {
      throw new Error(`网页返回 HTTP ${response.status}`);
    }
    const type = response.headers.get("content-type") ?? "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_RESPONSE_BYTES) {
      throw new Error("网页内容超过本机读取上限");
    }
    const raw = buffer.toString("utf8");
    if (type.includes("application/json")) {
      return {
        url: current.toString(),
        title: current.toString(),
        content: trimText(raw, MAX_DOCUMENT_CHARS),
        links: [],
        engine: "本机读取",
        focus: null,
      };
    }
    if (!type.includes("text/") && !type.includes("html") && !type.includes("json")) {
      throw new Error(`不支持读取的内容类型：${type || "未知"}`);
    }
    const parsed = htmlToText(raw);
    return {
      url: current.toString(),
      title: parsed.title || current.toString(),
      content: trimText(parsed.text, MAX_DOCUMENT_CHARS),
      links: pageLinks(parsed.text),
      engine: "本机读取",
      focus: null,
    };
  }
  throw new Error("网页重定向次数过多");
}

export async function fetchPage(value, focusValue) {
  const url = await assertPublicUrl(value);
  const focus = trimText(focusValue, 2000);
  const key = `fetch:${url}:${focus}`;
  const hit = cached(key);
  if (hit !== null) {
    return hit;
  }
  const errors = [];
  for (const [id, name, run] of [
    ["firecrawl", "Firecrawl", firecrawlFetch],
    ["keenable", "Keenable", keenableFetch],
    [null, "本机读取", null],
  ]) {
    const settings = id === null ? null : webProviderConfig(id);
    if (id !== null && (settings === null || !settings.enabled)) {
      continue;
    }
    try {
      const page = id === null
        ? await localFetch(url.toString(), AbortSignal.timeout(FETCH_TIMEOUT_MS))
        : await run(url.toString(), focus, AbortSignal.timeout(FETCH_TIMEOUT_MS), settings);
      return remember(key, page);
    } catch (error) {
      errors.push(`${name}：${error.message}`);
    }
  }
  throw new Error(`网页读取失败：${errors.join("；")}`);
}
