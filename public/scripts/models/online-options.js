// 在线模型选项：供助手与其他生成功能读取的供应商与模型清单。

import { getJson } from "../core/api.js";

const LABELS = { text: "文本", image: "图片", video: "视频" };

let cache = null;
let pending = null;

function sanitize(view) {
  return {
    providers: view.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
    })),
    models: view.models.map((model) => ({
      id: model.id,
      providerId: model.providerId,
      providerName: model.providerName,
      name: model.name,
      label: model.label,
      input: [...model.input],
      output: [...model.output],
      reasoning: model.reasoning ?? "default",
      reasoningStyle: model.reasoningStyle ?? "openai",
      contextWindow: model.contextWindow ?? 32768,
    })),
  };
}

function capabilities(values) {
  return values.map((key) => LABELS[key]).join("、");
}

export function onlineModelById(modelId) {
  if (cache === null || typeof modelId !== "string" || modelId === "") {
    return null;
  }
  const model = cache.models.find((item) => item.id === modelId);
  if (model === undefined) {
    return null;
  }
  return { model, provider: cache.providers.find((item) => item.id === model.providerId) ?? null };
}

export function assistantOnlineModels() {
  if (cache === null) {
    return [];
  }
  return cache.models.filter((model) => model.input.includes("text") && model.output.includes("text"));
}

export function onlineModelLabel(model) {
  return model.label === model.name ? model.label : `${model.label}（${model.name}）`;
}

export function onlineModelCapabilities(model) {
  const context = model.output.includes("text") ? ` 上下文窗口 ${Number(model.contextWindow ?? 32768).toLocaleString()} tokens。` : "";
  return `输入：${capabilities(model.input)}。输出：${capabilities(model.output)}。${context}`;
}

export async function loadOnlineOptions(force = false) {
  if (cache !== null && !force) {
    return cache;
  }
  if (pending !== null) {
    return pending;
  }
  pending = getJson("/api/online-models")
    .then((view) => {
      cache = sanitize(view);
      document.dispatchEvent(new CustomEvent("online-options-changed"));
      return cache;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

document.addEventListener("online-models-changed", () => {
  void loadOnlineOptions(true);
});
