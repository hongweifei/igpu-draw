// 联网服务配置：每个账号保存搜索供应商、接口地址、密钥与启用状态。

import { readDocument, writeDocument } from "../core/documents.mjs";

export const WEB_PROVIDERS = [
  {
    id: "firecrawl",
    label: "Firecrawl",
    note: "搜索与网页读取。免密钥有免费额度，填 Key 后使用个人配额。",
    baseUrl: "https://api.firecrawl.dev",
    keyless: true,
    fetch: true,
  },
  {
    id: "keenable",
    label: "Keenable",
    note: "搜索与网页读取。免密钥有免费额度，填 Key 后使用个人配额。",
    baseUrl: "https://api.keenable.ai",
    keyless: true,
    fetch: true,
  },
  {
    id: "tavily",
    label: "Tavily",
    note: "搜索。需要 API Key。",
    baseUrl: "https://api.tavily.com",
    keyless: false,
    fetch: false,
  },
  {
    id: "exa",
    label: "Exa",
    note: "搜索。需要 API Key。",
    baseUrl: "https://api.exa.ai",
    keyless: false,
    fetch: false,
  },
  {
    id: "searxng",
    label: "SearXNG",
    note: "搜索。填写可访问的 SearXNG 地址，可选访问 Token。",
    baseUrl: "",
    keyless: false,
    fetch: false,
  },
];

const ENV_KEYS = {
  firecrawl: "FIRECRAWL_API_KEY",
  keenable: "KEENABLE_API_KEY",
  tavily: "TAVILY_API_KEY",
  exa: "EXA_API_KEY",
};
const DOCUMENT_KIND = "web-search";

function provider(id) {
  return WEB_PROVIDERS.find((item) => item.id === id) ?? null;
}

function cleanUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return "";
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("联网服务地址不合法");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("联网服务地址必须使用 http 或 https");
  }
  return url.toString().replace(/\/+$/, "");
}

function cleanKey(value) {
  return typeof value === "string" ? value.trim().slice(0, 500) : "";
}

function defaults() {
  return Object.fromEntries(WEB_PROVIDERS.map((item) => [
    item.id,
    {
      enabled: item.id === "firecrawl" || item.id === "keenable",
      apiKey: "",
      baseUrl: item.baseUrl,
    },
  ]));
}

function normalize(raw) {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("联网服务配置必须是对象");
  }
  const source = raw.providers !== null && typeof raw.providers === "object" ? raw.providers : raw;
  const providers = {};
  for (const item of WEB_PROVIDERS) {
    const entry = source[item.id] !== null && typeof source[item.id] === "object" ? source[item.id] : {};
    const baseUrl = cleanUrl(entry.baseUrl ?? item.baseUrl);
    const apiKey = cleanKey(entry.apiKey);
    const enabled = entry.enabled === true;
    if (enabled && item.id === "searxng" && baseUrl === "") {
      throw new Error("SearXNG 需要填写服务地址");
    }
    if (enabled && item.id !== "searxng" && item.id !== "firecrawl" && item.id !== "keenable" && apiKey === "" && (process.env[ENV_KEYS[item.id]] ?? "") === "") {
      throw new Error(`${item.label} 需要 API Key`);
    }
    providers[item.id] = { enabled, apiKey, baseUrl };
  }
  return { providers };
}

function readAll() {
  const saved = readDocument(DOCUMENT_KIND, "config");
  return saved === null ? normalize({ providers: defaults() }) : normalize(saved);
}

async function writeAll(config) {
  writeDocument(DOCUMENT_KIND, "config", config);
}

export function webConfigView() {
  const config = readAll();
  return {
    providers: WEB_PROVIDERS.map((item) => {
      const entry = config.providers[item.id];
      const envKey = ENV_KEYS[item.id] ?? "";
      return {
        ...item,
        enabled: entry.enabled,
        apiKey: entry.apiKey,
        baseUrl: entry.baseUrl || item.baseUrl,
        envKey,
        envKeySet: envKey !== "" && (process.env[envKey] ?? "") !== "",
      };
    }),
  };
}

export async function saveWebConfig(body) {
  const config = normalize(body);
  await writeAll(config);
  return webConfigView();
}

export function webProviderConfig(id) {
  const item = provider(id);
  if (item === null) {
    return null;
  }
  const config = readAll();
  const entry = config.providers[id];
  const envKey = ENV_KEYS[id] ?? "";
  return {
    ...item,
    enabled: entry.enabled,
    apiKey: entry.apiKey !== "" ? entry.apiKey : (envKey === "" ? "" : (process.env[envKey] ?? "")),
    baseUrl: entry.baseUrl || item.baseUrl,
  };
}
