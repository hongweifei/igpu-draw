// Civitai LoRA 搜索：过滤 safetensors 版本、本地安装状态与预览图。
//
// 搜索默认经 civitai.red 透明镜像转发，镜像不可用时改用 civitai.com；
// 前端默认遮盖 NSFW 结果，参数可显式请求全部或仅 NSFW。

import path from "node:path";
import { existsSync } from "node:fs";
import {
  CONTENT_VALUES,
  PAGE_SIZE,
  PERIOD_VALUES,
  SORT_VALUES,
  apiHost,
  apiJson,
  previewImages,
} from "../../integrations/civitai.mjs";
import { managedVersions } from "../../backends/vigenflow-loras.mjs";
import { LORA_DIR } from "../../core/paths.mjs";
import { listLoraMetadata } from "../metadata.mjs";
import { isLoraFile, modelInfo, modelInfoCache } from "./model-info.mjs";

function installedIndex() {
  const versions = new Map();
  for (const item of listLoraMetadata()) {
    if (!existsSync(item.path)) {
      continue;
    }
    const versionId = Number(item.data.versionId);
    if (!Number.isSafeInteger(versionId)) {
      continue;
    }
    const relative = path.relative(LORA_DIR, item.path).replace(/\\/g, "/");
    const fileName = typeof item.data.fileName === "string" && item.data.fileName !== "" ? item.data.fileName : "*";
    let record = versions.get(versionId);
    if (record === undefined) {
      record = { any: relative, files: new Map() };
      versions.set(versionId, record);
    }
    record.files.set(fileName, relative);
  }
  return versions;
}

function normalizeVersion(version, installed, proxy, managed) {
  const files = Array.isArray(version.files) ? version.files : [];
  const modelFiles = files
    .filter(isLoraFile)
    .map((file) => {
      const found =
        installed?.files.get(file.name) ??
        (installed?.files.has("*") ? installed.any : null) ??
        null;
      return {
        name: file.name,
        sizeKB: typeof file.sizeKB === "number" ? file.sizeKB : null,
        primary: file.primary === true,
        installed: found !== null,
        file: found,
      };
    });
  const image = (version.images ?? []).find((item) => item.type === "image" || item.type === undefined);
  const preview = previewImages(image?.url, proxy);
  const installedFile = modelFiles.find((file) => file.installed)?.file ?? (files.length === 0 ? installed?.any ?? null : null);
  const primaryFile = modelFiles.find((file) => file.primary) ?? modelFiles[0] ?? null;
  const vigenflow = managed.get(String(version.id));
  return {
    id: version.id,
    name: typeof version.name === "string" ? version.name : "",
    baseModel: typeof version.baseModel === "string" ? version.baseModel : "",
    vigenflowManaged: vigenflow?.exists === true,
    vigenflowMissing: vigenflow !== undefined && vigenflow.exists !== true,
    paidAccess: version.paidAccess === true,
    trainedWords: Array.isArray(version.trainedWords)
      ? version.trainedWords.filter((word) => typeof word === "string" && word !== "")
      : [],
    ...preview,
    files: modelFiles,
    downloadable: modelFiles.length > 0 || files.length === 0,
    installed: installedFile !== null,
    installedFile,
    sizeKB: primaryFile?.sizeKB ?? null,
  };
}

function normalizeModel(model, installed, proxy, managed) {
  const info = modelInfo(model);
  const versions = (model.modelVersions ?? [])
    .map((version) => normalizeVersion(version, installed.get(Number(version.id)), proxy, managed))
    .filter((version) => version.downloadable)
    .slice(0, 12);
  if (versions.length === 0) {
    return null;
  }
  const pageUrl = `https://${apiHost()}/models/${model.id}`;
  const cached = { ...info, pageUrl };
  modelInfoCache.set(Number(model.id), cached);
  const previewVersion = versions.find((version) => version.preview !== null) ?? versions[0];
  return {
    id: model.id,
    name: info.name,
    creator: info.creator,
    nsfw: model.nsfw === true,
    downloads: typeof model.stats?.downloadCount === "number" ? model.stats.downloadCount : 0,
    license: info.license,
    licenseText: info.licenseText,
    description: info.description,
    pageUrl,
    preview: previewVersion.preview,
    previewFallback: previewVersion.previewFallback,
    versions,
  };
}

export async function searchLoras(params = {}) {
  const query = typeof params.query === "string" ? params.query.trim().slice(0, 120) : "";
  const sort = SORT_VALUES.has(params.sort) ? params.sort : "Most Downloaded";
  const period = PERIOD_VALUES.has(params.period) ? params.period : "AllTime";
  const cursor = typeof params.cursor === "string" ? params.cursor.slice(0, 500) : "";
  const baseModels = typeof params.baseModels === "string" ? params.baseModels.trim().slice(0, 80) : "";
  const proxy = params.proxy !== false;
  const content = CONTENT_VALUES.has(params.content)
    ? params.content
    : (params.nsfw === true ? "all" : "sfw");
  const vigenflowModel =
    typeof params.vigenflowModel === "string" ? params.vigenflowModel.trim().slice(0, 120) : "";
  const managed = vigenflowModel === "" ? new Map() : await managedVersions(vigenflowModel);
  const search = new URLSearchParams({
    types: "LORA",
    limit: String(PAGE_SIZE),
    sort,
    period,
    nsfw: content === "sfw" ? "false" : "true",
  });
  if (query !== "") {
    search.set("query", query);
  }
  if (cursor !== "") {
    search.set("cursor", cursor);
  }
  if (baseModels !== "") {
    search.set("baseModels", baseModels);
  }

  const payload = await apiJson(`/models?${search.toString()}`);
  const installed = installedIndex();
  const items = (payload.items ?? [])
    .map((model) => normalizeModel(model, installed, proxy, managed))
    .filter((item) => item !== null)
    .filter((item) =>
      content === "all"
        ? true
        : content === "nsfw"
          ? item.nsfw === true
          : item.nsfw !== true,
    );
  return {
    items,
    nextCursor: typeof payload.metadata?.nextCursor === "string" ? payload.metadata.nextCursor : null,
  };
}


