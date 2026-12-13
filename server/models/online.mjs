// 在线模型配置：保存供应商、模型与输入输出能力，供文本、图片与视频生成功能读取。
//
// 配置按用户保存在 SQLite 的 documents 表中。供应商持有接口地址与密钥，模型通过
// providerId 归属供应商，并声明自己接受的输入与输出类型。

import { DEFAULT_CONTEXT_WINDOW, clampContextWindow } from "../core/context-window.mjs";
import { readDocument, writeDocument } from "../core/documents.mjs";
import { cleanText } from "../core/util.mjs";

const MODALITIES = ["text", "image", "video"];
const PROTOCOLS = ["openai", "anthropic", "gemini"];
const DOCUMENT_KIND = "online-models";
const REASONING = ["default", "low", "medium", "high"];
const REASONING_STYLES = ["openai", "openrouter"];
const MAX_PROVIDERS = 50;
const MAX_MODELS = 200;

function cleanId(value, label) {
  const id = cleanText(value, 80);
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    throw new Error(`${label}标识不合法`);
  }
  return id;
}

function cleanBaseUrl(value) {
  const text = cleanText(value, 500);
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("供应商接口地址不合法");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("供应商接口地址必须使用 http 或 https");
  }
  return url.toString().replace(/\/+$/, "");
}

function cleanModalities(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`模型${label}支持必须是数组`);
  }
  const selected = new Set(value.filter((item) => MODALITIES.includes(item)));
  if (selected.size === 0) {
    throw new Error(`模型${label}支持至少选择一种类型`);
  }
  return MODALITIES.filter((item) => selected.has(item));
}

function cleanProvider(item) {
  if (typeof item !== "object" || item === null) {
    throw new Error("供应商配置不合法");
  }
  const name = cleanText(item.name, 80);
  if (name === "") {
    throw new Error("请填写供应商名称");
  }
  return {
    id: cleanId(item.id, "供应商"),
    name,
    baseUrl: cleanBaseUrl(item.baseUrl),
    apiKey: cleanText(item.apiKey, 500),
    protocol: PROTOCOLS.includes(item.protocol) ? item.protocol : "openai",
  };
}

function cleanModel(item, providerIds) {
  if (typeof item !== "object" || item === null) {
    throw new Error("模型配置不合法");
  }
  const providerId = cleanId(item.providerId, "模型所属供应商");
  if (!providerIds.has(providerId)) {
    throw new Error("模型所属供应商不存在");
  }
  const name = cleanText(item.name, 160);
  if (name === "") {
    throw new Error("请填写模型标识");
  }
  const input = cleanModalities(item.input, "输入");
  const output = cleanModalities(item.output, "输出");
  const rawReferenceLimit = Number(item.referenceLimit);
  const referenceLimit = input.includes("image")
    ? Number.isFinite(rawReferenceLimit)
      ? Math.max(0, Math.min(10, Math.round(rawReferenceLimit)))
      : 1
    : 0;
  return {
    id: cleanId(item.id, "模型"),
    providerId,
    name,
    label: cleanText(item.label, 120) || name,
    input,
    output,
    referenceLimit,
    reasoning: REASONING.includes(item.reasoning) ? item.reasoning : "default",
    reasoningStyle: REASONING_STYLES.includes(item.reasoningStyle) ? item.reasoningStyle : "openai",
    contextWindow: Number.isFinite(Number(item.contextWindow))
      ? clampContextWindow(item.contextWindow)
      : DEFAULT_CONTEXT_WINDOW,
  };
}

function normalize(raw) {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("在线模型配置必须是对象");
  }
  const providers = Array.isArray(raw.providers) ? raw.providers.slice(0, MAX_PROVIDERS).map(cleanProvider) : [];
  const providerIds = new Set(providers.map((provider) => provider.id));
  if (providerIds.size !== providers.length) {
    throw new Error("供应商标识不能重复");
  }
  const models = Array.isArray(raw.models) ? raw.models.slice(0, MAX_MODELS).map((item) => cleanModel(item, providerIds)) : [];
  const modelIds = new Set(models.map((model) => model.id));
  if (modelIds.size !== models.length) {
    throw new Error("模型标识不能重复");
  }
  const names = new Set();
  for (const model of models) {
    const key = `${model.providerId}\n${model.name}`;
    if (names.has(key)) {
      throw new Error(`同一供应商下的模型标识不能重复：${model.name}`);
    }
    names.add(key);
  }
  return { providers, models };
}

function readAll() {
  const saved = readDocument(DOCUMENT_KIND, "config");
  return saved === null ? { providers: [], models: [] } : normalize(saved);
}

async function writeAll(config) {
  writeDocument(DOCUMENT_KIND, "config", config);
}

function summary(config) {
  const columns = {};
  for (const model of config.models) {
    for (const key of model.input) {
      columns[`in:${key}`] = (columns[`in:${key}`] ?? 0) + 1;
    }
    for (const key of model.output) {
      columns[`out:${key}`] = (columns[`out:${key}`] ?? 0) + 1;
    }
  }
  return {
    providers: config.providers.length,
    models: config.models.length,
    input: Object.fromEntries(MODALITIES.map((key) => [key, columns[`in:${key}`] ?? 0])),
    output: Object.fromEntries(MODALITIES.map((key) => [key, columns[`out:${key}`] ?? 0])),
  };
}

export function onlineModel(modelId) {
  const config = readAll();
  const model = config.models.find((item) => item.id === modelId);
  if (model === undefined) {
    return null;
  }
  const provider = config.providers.find((item) => item.id === model.providerId);
  if (provider === undefined) {
    return null;
  }
  return { model, provider };
}

export function onlineModelsView() {
  const config = readAll();
  return {
    providers: config.providers.map((provider) => ({ ...provider, models: config.models.filter((model) => model.providerId === provider.id).length })),
    models: config.models.map((model) => ({
      ...model,
      providerName: config.providers.find((provider) => provider.id === model.providerId)?.name ?? "",
    })),
    summary: summary(config),
  };
}

export async function saveOnlineModels(body) {
  const config = normalize(body);
  await writeAll(config);
  return onlineModelsView();
}
