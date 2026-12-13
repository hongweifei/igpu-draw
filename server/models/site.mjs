// Civitai 模型站点：搜索模型，选择版本与文件，下载到指定模型目录。
//
// 站点只处理基础模型文件，LoRA 仍由 LoRA 站点管理。下载进入统一下载管理器，
// 支持 Civitai 令牌、镜像、SHA-256 与 safetensors 校验；模型文件按所选根目录
// 与类别落位，已有同名文件时使用版本后缀，绝不覆盖。

import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  CONTENT_VALUES,
  PAGE_SIZE,
  PERIOD_VALUES,
  SORT_VALUES,
  TRUSTED_DOWNLOAD_HOSTS,
  activeApiHost,
  apiJson,
  plainText,
  proxyImage,
} from "../integrations/civitai.mjs";
import { downloadFile, enqueue, listTasks, taskBySubject } from "../downloads/index.mjs";
import { modelRoots, rootById, safeModelPath } from "./roots.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";

const MODEL_CATEGORIES = new Set([
  "checkpoints",
  "diffusion_models",
  "text_encoders",
  "vae",
  "upscale_models",
  "controlnet",
]);
const MODEL_EXTENSIONS = new Set([".safetensors", ".ckpt", ".pt", ".pth", ".gguf", ".bin"]);

function safeFileName(value) {
  const base = path.basename(String(value ?? "").replace(/\\/g, "/"));
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  if (cleaned === "" || cleaned === "." || cleaned === "..") {
    throw new Error("文件名无效");
  }
  return cleaned;
}

function modelFile(file) {
  if (file === null || typeof file !== "object") {
    return false;
  }
  if (file.type !== undefined && file.type !== "Model") {
    return false;
  }
  const name = String(file.name ?? "").toLowerCase();
  if (![...MODEL_EXTENSIONS].some((extension) => name.endsWith(extension))) {
    return false;
  }
  if (typeof file.downloadUrl !== "string" || file.downloadUrl === "") {
    return false;
  }
  return true;
}

function installedFileName(fileName) {
  return modelFileNamed(fileName);
}

function normalizeVersion(version, proxy) {
  const files = (Array.isArray(version.files) ? version.files : [])
    .filter(modelFile)
    .map((file) => ({
      name: String(file.name),
      sizeKB: typeof file.sizeKB === "number" ? file.sizeKB : null,
      primary: file.primary === true,
      installed: installedFileName(String(file.name)),
      sha256: typeof file.hashes?.SHA256 === "string" ? file.hashes.SHA256.toLowerCase() : "",
    }));
  if (files.length === 0) {
    return null;
  }
  const image = (version.images ?? []).find((item) => item.type === "image" || item.type === undefined);
  const preview = typeof image?.url === "string" && image.url !== "" ? image.url : null;
  return {
    id: version.id,
    name: typeof version.name === "string" ? version.name : "",
    baseModel: typeof version.baseModel === "string" ? version.baseModel : "",
    createdAt: typeof version.createdAt === "string" ? version.createdAt : "",
    files,
    preview: preview === null || !proxy ? preview : proxyImage(preview),
    previewFallback: preview,
  };
}

function normalizeModel(model, proxy, options = {}) {
  const full = options.full === true;
  const versions = (model.modelVersions ?? [])
    .map((version) => normalizeVersion(version, proxy))
    .filter((version) => version !== null)
    .slice(0, full ? 100 : 8);
  if (versions.length === 0) {
    return null;
  }
  const pageUrl = `https://civitai.com/models/${model.id}`;
  const stats = model.stats ?? {};
  const commercial = Array.isArray(model.allowCommercialUse)
    ? model.allowCommercialUse.filter((value) => typeof value === "string" && value !== "")
    : [];
  return {
    id: model.id,
    name: typeof model.name === "string" ? model.name : "",
    type: typeof model.type === "string" ? model.type : "Checkpoint",
    nsfw: model.nsfw === true,
    creator: typeof model.creator?.username === "string" ? model.creator.username : "",
    description: plainText(model.description).slice(0, full ? 20000 : 600),
    downloads: Number(stats.downloadCount) || 0,
    thumbs: Number(stats.thumbsUpCount) || 0,
    tags: full && Array.isArray(model.tags)
      ? model.tags.filter((tag) => typeof tag === "string" && tag !== "")
      : [],
    licenseText: [
      model.allowNoCredit === true ? "无需署名" : "需要署名",
      commercial.length === 0 ? "商业用途未声明" : `商用：${commercial.join(" / ")}`,
      model.allowDerivatives === true ? "允许派生" : "禁止派生",
    ].join("；"),
    pageUrl,
    preview: versions.find((version) => version.preview !== null)?.preview ?? null,
    previewFallback: versions.find((version) => version.previewFallback !== null)?.previewFallback ?? null,
    versions,
  };
}

function rootsView() {
  return modelRoots().map((root) => ({
    id: root.id,
    label: root.label,
    available: root.available,
  }));
}

export async function searchModels(params = {}, token = "") {
  await scanModelResources();
  const query = typeof params.query === "string" ? params.query.trim().slice(0, 120) : "";
  const sort = SORT_VALUES.has(params.sort) ? params.sort : "Most Downloaded";
  const period = PERIOD_VALUES.has(params.period) ? params.period : "AllTime";
  const content = CONTENT_VALUES.has(params.content) ? params.content : "sfw";
  const baseModel = typeof params.baseModel === "string" ? params.baseModel.trim().slice(0, 80) : "";
  const cursor = typeof params.cursor === "string" ? params.cursor.slice(0, 500) : "";
  const proxy = params.proxy !== false && params.proxy !== "false";
  const search = new URLSearchParams({
    types: "Checkpoint",
    limit: String(PAGE_SIZE),
    sort,
    period,
  });

  if (query !== "") {
    search.set("query", query);
  }
  if (content !== "all") {
    search.set("nsfw", content === "nsfw" ? "true" : "false");
  }
  if (baseModel !== "") {
    search.set("baseModels", baseModel);
  }
  if (cursor !== "") {
    search.set("cursor", cursor);
  }
  const payload = await apiJson(`/models?${search.toString()}`, {
    token,
    allowMirror: params.allowMirror === true || params.allowMirror === "true",
  });
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const items = rawItems
    .filter((model) => content !== "sfw" || model.nsfw !== true)
    .map((model) => normalizeModel(model, proxy))
    .filter((model) => model !== null);
  return {
    items,
    nextCursor: typeof payload.metadata?.nextCursor === "string" ? payload.metadata.nextCursor : null,
    roots: rootsView(),
  };
}

function downloadRequest(rawUrl, token, allowMirror) {
  const url = new URL(rawUrl);
  const trusted = TRUSTED_DOWNLOAD_HOSTS.has(url.hostname);
  if (trusted) {
    if (token !== "" && !allowMirror) {
      url.hostname = "civitai.com";
    } else if (activeApiHost() !== null) {
      url.hostname = activeApiHost();
    }
  }
  return { url, trusted };
}

function chooseTarget(directory, fileName, versionId) {
  const safe = safeFileName(fileName);
  const target = path.join(directory, safe);
  if (!existsSync(target)) {
    return target;
  }
  const stem = path.basename(safe, path.extname(safe));
  const alternate = path.join(directory, `${stem}-${versionId}${path.extname(safe)}`);
  if (!existsSync(alternate)) {
    return alternate;
  }
  throw new Error("目标目录已有同名与同版本模型，请先处理该文件");
}

async function runDownload(ctx, { versionId, fileName, token, allowMirror, rootId, category }) {
  const version = await apiJson(`/model-versions/${versionId}`, { token, allowMirror });
  const files = (Array.isArray(version.files) ? version.files : []).filter(modelFile);
  const file = fileName === ""
    ? (files.find((item) => item.primary === true) ?? files[0])
    : files.find((item) => item.name === fileName);
  if (file === undefined) {
    throw new Error("该版本没有指定的模型文件");
  }
  const root = rootById(rootId);
  const base = (typeof version.baseModel === "string" ? version.baseModel : "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "unknown";
  const { relative: requested } = safeModelPath(root, `${category}/civitai/${base}/${safeFileName(file.name)}`);
  const directory = path.dirname(path.resolve(root.directory, requested));
  await mkdir(directory, { recursive: true });
  const target = chooseTarget(directory, file.name, versionId);
  const relative = path.relative(root.directory, target).replace(/\\/g, "/");
  const expectedSha = typeof file.hashes?.SHA256 === "string" ? file.hashes.SHA256.toLowerCase() : "";
  const { url, trusted } = downloadRequest(file.downloadUrl, token, allowMirror);
  const headers = trusted && token !== "" ? { Authorization: `Bearer ${token}` } : {};
  ctx.update({
    label: `Civitai 模型 · ${file.name}`,
    source: `https://civitai.com/models/${version.modelId ?? ""}`,
    target,
    meta: { site: "civitai-model", versionId, fileName: file.name, root: root.id, category },
  });
  ctx.setPausable(true);
  ctx.setCancellable(true);
  const validate = path.extname(target).toLowerCase() === ".safetensors" ? validateSafetensors : null;
  const result = await downloadFile(ctx, {
    url: String(url),
    target,
    headers,
    expectedSha256: expectedSha === "" ? null : expectedSha,
    expectedBytes: 0,
    validate,
  });
  ctx.report({ phase: "完成", received: result.bytes, total: result.bytes });
  return { file: relative, root: root.id, category };
}

function siteState(task) {
  const meta = task.meta ?? {};
  return {
    siteKey: meta.siteKey ?? task.id,
    taskId: task.id,
    versionId: meta.versionId ?? null,
    fileName: meta.fileName ?? "",
    phase: task.phase,
    status: task.status,
    running: task.status === "queued" || task.status === "running",
    paused: task.status === "paused",
    received: task.received,
    total: task.total,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.status === "failed" ? task.error : null,
    done: task.status === "completed",
    file: meta.file ?? task.result?.file ?? null,
    root: meta.root ?? null,
    category: meta.category ?? null,
    modelName: typeof meta.modelName === "string" ? meta.modelName : "",
    baseModel: typeof meta.baseModel === "string" ? meta.baseModel : "",
  };
}

export async function modelDetail(id, token = "", params = {}) {
  await scanModelResources();
  const modelId = Number(id);
  if (!Number.isInteger(modelId) || modelId <= 0) {
    throw new Error("无效的模型编号");
  }
  const proxy = params.proxy !== false && params.proxy !== "false";
  const model = await apiJson(`/models/${modelId}`, {
    token,
    allowMirror: params.allowMirror === true || params.allowMirror === "true",
  });
  const result = normalizeModel(model, proxy, { full: true });
  if (result === null) {
    throw new Error("该模型没有可下载文件");
  }
  return result;
}

export function startModelDownload(body = {}) {
  const versionId = String(body.versionId ?? "");
  if (!/^\d+$/.test(versionId)) {
    throw new Error("无效的模型版本");
  }
  const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 300) : "";
  const rootId = typeof body.root === "string" ? body.root : "comfyui";
  const category = typeof body.category === "string" ? body.category : "checkpoints";
  if (!MODEL_CATEGORIES.has(category)) {
    throw new Error("未知的模型类别");
  }
  rootById(rootId);
  const token = typeof body.token === "string" ? body.token.trim().slice(0, 500) : "";
  const modelName = typeof body.modelName === "string" ? body.modelName.trim().slice(0, 200) : "";
  const baseModel = typeof body.baseModel === "string" ? body.baseModel.trim().slice(0, 80) : "";
  const siteKey = `${versionId}:${fileName}:${rootId}:${category}`;
  const subject = `civitai-model:${siteKey}`;
  const existing = taskBySubject(subject);
  if (existing !== null && ["queued", "running", "paused"].includes(existing.status)) {
    return siteState(existing);
  }
  const task = enqueue({
    kind: "model",
    subject,
    label: `Civitai 模型 · ${fileName === "" ? versionId : fileName}`,
    source: "Civitai",
    target: "",
    meta: {
      site: "civitai-model",
      siteKey,
      versionId: Number(versionId),
      fileName,
      root: rootId,
      category,
      modelName,
      baseModel,
    },
    replaceFinishedSubject: true,
    network: true,
    runner: (ctx) =>
      runDownload(ctx, {
        versionId,
        fileName,
        token,
        allowMirror: body.allowMirror === true,
        rootId,
        category,
      }),
  });
  return siteState(task);
}

export function modelSiteDownloads() {
  return listTasks("model")
    .filter((task) => task.meta?.site === "civitai-model")
    .filter(
      (task) => task.status !== "completed" || task.target === "" || existsSync(task.target),
    )
    .map(siteState);
}
