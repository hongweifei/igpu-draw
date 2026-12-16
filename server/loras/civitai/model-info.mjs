// Civitai 模型信息：作者、许可与描述，供搜索结果和下载元数据复用。

import { apiHost, apiJson, licenseInfo, licenseText, plainText } from "../../integrations/civitai.mjs";

const MAX_DESCRIPTION = 800;

export const modelInfoCache = new Map();

export function modelInfo(model) {
  const license = licenseInfo(model);
  return {
    id: typeof model.id === "number" ? model.id : null,
    name: typeof model.name === "string" ? model.name : "",
    creator: typeof model.creator?.username === "string" ? model.creator.username : "",
    license,
    licenseText: licenseText(license),
    description: plainText(model.description).slice(0, MAX_DESCRIPTION),
  };
}

export function isLoraFile(file) {
  if (file === null || typeof file !== "object") {
    return false;
  }
  if (file.type !== undefined && file.type !== "Model") {
    return false;
  }
  const format = file.metadata?.format;
  return format === "SafeTensor" || (typeof file.name === "string" && file.name.toLowerCase().endsWith(".safetensors"));
}

export async function resolveModelInfo(version) {
  const modelId = Number(version.modelId);
  if (Number.isSafeInteger(modelId)) {
    const cached = modelInfoCache.get(modelId);
    if (cached !== undefined) {
      return cached;
    }
    try {
      const model = await apiJson(`/models/${modelId}`);
      const info = modelInfo(model);
      const pageUrl = `https://${apiHost()}/models/${modelId}`;
      const result = { ...info, pageUrl };
      modelInfoCache.set(modelId, result);
      return result;
    } catch {
      return {
        id: modelId,
        name: version.model?.name ?? "",
        creator: "",
        license: null,
        licenseText: "",
        description: "",
        pageUrl: `https://${apiHost()}/models/${modelId}`,
      };
    }
  }
  return {
    id: null,
    name: version.model?.name ?? "",
    creator: "",
    license: null,
    licenseText: "",
    description: "",
    pageUrl: "",
  };
}


