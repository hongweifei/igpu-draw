// Civitai LoRA 站点：搜索、版本详情、下载与 VigenFlow 清单注册。
//
// 搜索默认经 civitai.red 透明镜像转发，镜像不可用时改用 civitai.com；
// 成功的主机会缓存，也可以用 CIVITAI_HOST 指定首选主机。下载写入 iGPU Draw
// loras 目录下的 civitai 子目录，文件按发行方给出的 SHA-256 校验并检查
// safetensors 头部，然后在旁边写一份 iGPU Draw 元数据。当前通道是 VigenFlow
// 时，清单里权重齐全的版本直接复用；清单条目缺权重时作为可下载版本返回，
// 下载完成后更新该条目的文件路径；新的兼容版本注册到该模型的 loras.jsonc；
// 不兼容版本只保存到本地；注册结果与所在模型写入 sidecar，供重启和引擎
// 重装后恢复。
//
// 密钥只随下载请求发送，并且只放在 Authorization 请求头；默认只允许直连
// civitai.com，用户显式允许后才经 civitai.red 镜像转发。预览图默认经公开
// 图片代理加载，可以关闭；NSFW 预览由前端默认遮盖。

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CONTENT_VALUES,
  PAGE_SIZE,
  PERIOD_VALUES,
  SORT_VALUES,
  TRUSTED_DOWNLOAD_HOSTS,
  activeApiHost,
  apiHost,
  apiJson,
  plainText,
  previewImages,
} from "../integrations/civitai.mjs";
import { managedVersions, registerLora } from "../backends/vigenflow-loras.mjs";
import { siteBaseModelsForModel } from "../models/catalog.mjs";
import { downloadFile, enqueue, listTasks, taskBySubject } from "../downloads/index.mjs";
import { LORA_DIR } from "../core/paths.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";

const DOWNLOAD_SUBDIR = "civitai";
const SIDECAR_SUFFIX = ".igpu-draw.json";
const MAX_DESCRIPTION = 800;

const modelInfoCache = new Map();

function licenseInfo(model) {
  return {
    noCredit: model.allowNoCredit === true,
    commercialUse: Array.isArray(model.allowCommercialUse)
      ? model.allowCommercialUse.filter((value) => typeof value === "string" && value !== "")
      : [],
    derivatives: model.allowDerivatives === true,
    differentLicense: model.allowDifferentLicense === true,
  };
}

function licenseText(license) {
  return [
    license.noCredit ? "无需署名" : "需要署名",
    license.commercialUse.length === 0 ? "商业用途未声明" : `商用范围：${license.commercialUse.join(" / ")}`,
    license.derivatives ? "允许派生" : "禁止派生",
    license.differentLicense ? "可换用其他许可" : "需沿用原许可",
  ].join("；");
}

function modelInfo(model) {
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

function isLoraFile(file) {
  if (file === null || typeof file !== "object") {
    return false;
  }
  if (file.type !== undefined && file.type !== "Model") {
    return false;
  }
  const format = file.metadata?.format;
  return format === "SafeTensor" || (typeof file.name === "string" && file.name.toLowerCase().endsWith(".safetensors"));
}

function readSidecar(file) {
  try {
    return JSON.parse(readFileSync(`${file}${SIDECAR_SUFFIX}`, "utf8"));
  } catch {
    return null;
  }
}

function installedIndex() {
  const versions = new Map();
  const walk = (directory) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(SIDECAR_SUFFIX)) {
        continue;
      }
      const meta = readSidecar(full.slice(0, -SIDECAR_SUFFIX.length));
      if (meta === null) {
        continue;
      }
      const target = full.slice(0, -SIDECAR_SUFFIX.length);
      if (!existsSync(target)) {
        continue;
      }
      const versionId = Number(meta.versionId);
      if (!Number.isSafeInteger(versionId)) {
        continue;
      }
      const relative = path.relative(LORA_DIR, target).replace(/\\/g, "/");
      const fileName = typeof meta.fileName === "string" && meta.fileName !== "" ? meta.fileName : "*";
      let record = versions.get(versionId);
      if (record === undefined) {
        record = { any: relative, files: new Map() };
        versions.set(versionId, record);
      }
      record.files.set(fileName, relative);
    }
  };
  walk(LORA_DIR);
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

function safeFileName(name) {
  const base = path.basename(typeof name === "string" && name !== "" ? name : "lora.safetensors");
  let safe = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (safe === "") {
    safe = "lora.safetensors";
  }
  if (!safe.toLowerCase().endsWith(".safetensors")) {
    safe = `${safe}.safetensors`;
  }
  const stem = safe.slice(0, -".safetensors".length).slice(0, 120) || "lora";
  safe = `${stem}.safetensors`;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) {
    safe = `_${safe}`;
  }
  return safe;
}

function sameFile(meta, versionId, fileName) {
  return (
    meta !== null &&
    Number(meta.versionId) === Number(versionId) &&
    meta.fileName === fileName &&
    typeof meta.sha256 === "string" &&
    meta.sha256 !== "" &&
    Number.isSafeInteger(Number(meta.bytes))
  );
}

function chooseTarget(directory, fileName, versionId) {
  const safe = safeFileName(fileName);
  const target = path.join(directory, safe);
  if (!existsSync(target)) {
    return { target, existing: false, meta: null };
  }
  const meta = readSidecar(target);
  if (meta !== null && Number(meta.versionId) === Number(versionId) && meta.fileName === fileName) {
    if (!sameFile(meta, versionId, fileName) || statSync(target).size !== Number(meta.bytes)) {
      throw new Error("同名 LoRA 文件已存在，但记录的大小或校验信息不一致，请先处理该文件");
    }
    return { target, existing: true, meta };
  }

  const stem = safe.slice(0, -".safetensors".length);
  const alternate = path.join(directory, `${stem}-${versionId}.safetensors`);
  if (!existsSync(alternate)) {
    return { target: alternate, existing: false, meta: null };
  }
  const alternateMeta = readSidecar(alternate);
  if (sameFile(alternateMeta, versionId, fileName) && statSync(alternate).size === Number(alternateMeta.bytes)) {
    return { target: alternate, existing: true, meta: alternateMeta };
  }
  throw new Error("同名 LoRA 文件已存在，请在 loras/civitai 中处理");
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

async function resolveModelInfo(version) {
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

async function registerInVigenflow(state, meta) {
  if (state.channel !== "npu" || state.model === "" || state.file === null) {
    return;
  }
  try {
    const result = await registerLora({
      model: state.model,
      file: path.resolve(LORA_DIR, state.file),
      name: path.basename(state.file, ".safetensors"),
      trigger: meta.trigger ?? "",
      source: meta.versionPageUrl ?? meta.pageUrl ?? "",
      license: meta.licenseText ?? "",
    });
    state.registered = result.registered === true;
    if (!state.registered && result.reason !== undefined) {
      state.warning = `已保存，但未注册到 VigenFlow：${result.reason}`;
    }
  } catch (error) {
    state.warning = `已保存，但未注册到 VigenFlow：${error.message}`;
  }
}

async function writeSidecar(target, metadata) {
  const sidecar = `${target}${SIDECAR_SUFFIX}`;
  const temporary = `${sidecar}.tmp`;
  await writeFile(temporary, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  try {
    await rename(temporary, sidecar);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function runLora(ctx, { versionId, fileName, token, allowMirror, channel, model }) {
  const version = await apiJson(`/model-versions/${versionId}`);
  const files = Array.isArray(version.files) ? version.files.filter(isLoraFile) : [];
  if (files.length === 0) {
    throw new Error("该版本没有 safetensors 模型文件");
  }
  const file =
    fileName === ""
      ? (files.find((item) => item.primary === true) ?? files[0])
      : files.find((item) => item.name === fileName);
  if (file === undefined) {
    throw new Error("该版本没有指定的 safetensors 文件");
  }
  if (typeof file.downloadUrl !== "string" || file.downloadUrl === "") {
    throw new Error("该版本没有提供下载地址");
  }
  const expected = typeof file.hashes?.SHA256 === "string" ? file.hashes.SHA256.toLowerCase() : "";
  if (expected === "") {
    throw new Error("Civitai 没有提供 SHA-256，无法校验下载文件");
  }

  let registrationChannel = channel;
  let registrationModel = model;
  const versionBaseModel = typeof version.baseModel === "string" ? version.baseModel : "";
  if (registrationChannel === "npu" && registrationModel !== "") {
    const bases = siteBaseModelsForModel(registrationModel);
    if (!bases.includes(versionBaseModel)) {
      registrationChannel = "";
      registrationModel = "";
      ctx.report({ detail: "当前 VigenFlow 模型与基础模型不兼容，文件只保存到本地" });
    }
  }

  const info = await resolveModelInfo(version);
  const directory = path.join(LORA_DIR, DOWNLOAD_SUBDIR);
  await mkdir(directory, { recursive: true });
  const { target } = chooseTarget(directory, file.name, versionId);
  const relative = path.relative(LORA_DIR, target).replace(/\\/g, "/");
  const trained = Array.isArray(version.trainedWords)
    ? version.trainedWords.filter((word) => typeof word === "string" && word !== "")
    : [];
  const modelPageUrl = Number.isSafeInteger(Number(version.modelId))
    ? `https://civitai.com/models/${version.modelId}`
    : info.pageUrl;
  const versionPageUrl = modelPageUrl === "" ? "" : `${modelPageUrl}?modelVersionId=${versionId}`;
  const makeMetadata = (bytes) => ({
    source: "civitai",
    versionId: Number(versionId),
    fileName: file.name,
    versionName: typeof version.name === "string" ? version.name : "",
    baseModel: typeof version.baseModel === "string" ? version.baseModel : "",
    trigger: trained.join(", "),
    pageUrl: modelPageUrl,
    versionPageUrl,
    modelId: version.modelId ?? null,
    modelName: info.name,
    creator: info.creator,
    license: info.license,
    licenseText: info.licenseText,
    description: info.description,
    usageControl: typeof version.usageControl === "string" ? version.usageControl : "",
    paidAccess: version.paidAccess ?? null,
    sha256: expected,
    bytes,
  });

  ctx.update({
    label: `${info.name === "" ? "Civitai LoRA" : info.name} · ${file.name}`,
    source: modelPageUrl,
    target,
    meta: {
      versionId: Number(versionId),
      fileName: file.name,
      channel: registrationChannel,
      model: registrationModel,
    },
  });
  const { url, trusted } = downloadRequest(file.downloadUrl, token, allowMirror);
  const headers = trusted && token !== "" ? { Authorization: `Bearer ${token}` } : {};
  ctx.setPausable(true);

  let metadata = null;
  let result;
  try {
    result = await downloadFile(ctx, {
      url: String(url),
      target,
      headers,
      expectedSha256: expected,
      reuseExisting: true,
      validate: validateSafetensors,
      beforeFinalize: async (temporary) => {
        metadata = makeMetadata(statSync(temporary).size);
        await writeSidecar(target, metadata);
      },
    });
  } catch (error) {
    if (ctx.cancelled || ctx.paused) {
      throw error;
    }
    if (/401|登录|Unauthorized|API Key/i.test(error.message)) {
      ctx.setRetryable(false);
    }
    if (token !== "" && !allowMirror && error.message.startsWith("无法连接")) {
      throw new Error(`无法直连 civitai.com：${error.message}；如果允许密钥经镜像转发，请勾选镜像选项`);
    }
    throw error;
  }
  if (metadata === null) {
    metadata = makeMetadata(result.bytes);
    await writeSidecar(target, metadata);
  }

  ctx.setPausable(false);
  ctx.update({ meta: { file: relative } });
  const registration = {
    channel: registrationChannel,
    model: registrationModel,
    file: relative,
    registered: false,
    warning: null,
  };
  await registerInVigenflow(registration, metadata);
  if (registration.registered && registrationModel !== "") {
    const models = new Set(Array.isArray(metadata.vigenflowModels) ? metadata.vigenflowModels : []);
    models.add(registrationModel);
    metadata.vigenflowModels = [...models];
    await writeSidecar(target, metadata);
  }
  ctx.update({
    meta: {
      file: relative,
      registered: registration.registered,
      warning: registration.warning,
    },
  });
  if (registration.warning) {
    ctx.report({ detail: registration.warning });
  }
  return { file: relative, registered: registration.registered, warning: registration.warning };
}

function siteState(task) {
  const meta = task.meta ?? {};
  const active = task.status === "queued" || task.status === "running";
  return {
    id: meta.siteKey ?? task.id,
    taskId: task.id,
    versionId: meta.versionId ?? null,
    fileName: meta.fileName ?? "",
    phase: task.phase,
    status: task.status,
    running: active,
    paused: task.status === "paused",
    cancelled: task.status === "cancelled",
    received: task.received,
    total: task.total,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.status === "failed" ? task.error : null,
    done: task.status === "completed",
    file: meta.file ?? task.result?.file ?? null,
    registered: meta.registered ?? task.result?.registered ?? false,
    warning: meta.warning ?? task.result?.warning ?? null,
  };
}

export function downloadStates() {
  return listTasks("lora")
    .filter((task) => task.restored !== true)
    .filter((task) => typeof task.meta?.siteKey === "string")
    .filter(
      (task) =>
        task.status !== "completed" ||
        typeof task.meta?.file !== "string" ||
        existsSync(path.join(LORA_DIR, task.meta.file)),
    )
    .map(siteState);
}

// 开始下载；同一版本与文件正在下载或暂停时直接返回现有状态。
export function startDownload(versionId, token, options = {}) {
  const id = String(versionId ?? "");
  if (!/^\d+$/.test(id)) {
    throw new Error("无效的模型版本");
  }
  const fileName = typeof options.fileName === "string" ? options.fileName.slice(0, 300) : "";
  const siteKey = fileName === "" ? id : `${id}:${fileName}`;
  const subject = `lora:${siteKey}`;
  const existing = taskBySubject(subject);
  if (existing !== null && ["queued", "running", "paused"].includes(existing.status)) {
    return siteState(existing);
  }

  const tokenValue = typeof token === "string" ? token.trim().slice(0, 500) : "";
  const channel = options.channel === "npu" ? "npu" : "";
  const model = typeof options.model === "string" ? options.model.slice(0, 120) : "";
  const task = enqueue({
    kind: "lora",
    subject,
    label: "Civitai LoRA",
    source: "Civitai",
    target: "",
    meta: { siteKey, versionId: Number(id), fileName, channel, model },
    replaceFinishedSubject: true,
    network: true,
    runner: (ctx) =>
      runLora(ctx, {
        versionId: id,
        fileName,
        token: tokenValue,
        allowMirror: options.allowMirror === true,
        channel,
        model,
      }),
  });
  return siteState(task);
}