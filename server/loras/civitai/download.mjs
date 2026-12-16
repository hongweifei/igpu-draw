// Civitai LoRA 下载：选择目标文件、校验 safetensors 并注册到 VigenFlow 清单。
//
// 下载写入 iGPU Draw loras 目录下的 civitai 子目录，文件按发行方给出的
// SHA-256 校验并检查 safetensors 头部，然后在旁边写一份 iGPU Draw 元数据。
// 当前通道是 VigenFlow 时，清单里权重齐全的版本直接复用；新的兼容版本注册到
// 该模型的 loras.jsonc。密钥只随下载请求发送，并只放在 Authorization 请求头；
// 默认只允许直连 civitai.com，用户显式允许后才经 civitai.red 镜像转发。

import { existsSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { apiJson, baseModelSlug, downloadRequest } from "../../integrations/civitai.mjs";
import { registerLora } from "../../backends/vigenflow-loras.mjs";
import { siteBaseModelsForModel } from "../../models/catalog.mjs";
import { downloadFile, enqueue, taskBySubject } from "../../downloads/index.mjs";
import { LORA_DIR } from "../../core/paths.mjs";
import { safeFileName as sanitizeFileName } from "../../models/filenames.mjs";
import { validateSafetensors } from "../../core/safetensors.mjs";
import { readLoraMetadata, writeLoraMetadata } from "../metadata.mjs";
import { isLoraFile, resolveModelInfo } from "./model-info.mjs";
import { siteState } from "./state.mjs";

const DOWNLOAD_SUBDIR = "civitai";

function safeFileName(name) {
  let safe = sanitizeFileName(name, "lora.safetensors");
  if (!safe.toLowerCase().endsWith(".safetensors")) {
    safe = `${safe}.safetensors`;
  }
  const stem = safe.slice(0, -".safetensors".length).slice(0, 120) || "lora";
  return `${stem}.safetensors`;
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
  const meta = readLoraMetadata(target);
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
  const alternateMeta = readLoraMetadata(alternate);
  if (sameFile(alternateMeta, versionId, fileName) && statSync(alternate).size === Number(alternateMeta.bytes)) {
    return { target: alternate, existing: true, meta: alternateMeta };
  }
  throw new Error("同名 LoRA 文件已存在，请在 loras/civitai 中处理");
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
  const base = baseModelSlug(version.baseModel);
  const directory = path.join(LORA_DIR, DOWNLOAD_SUBDIR, base);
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
        writeLoraMetadata(target, metadata);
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
    writeLoraMetadata(target, metadata);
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
    writeLoraMetadata(target, metadata);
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