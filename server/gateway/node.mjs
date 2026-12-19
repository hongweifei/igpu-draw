// 网关的节点目标：把图片请求交给统一生成作业，并按节点标识在本机或远程执行。

import { readFile } from "node:fs/promises";
import { cleanText, randomSeed, sleep } from "../core/util.mjs";
import { activeJobView, cancelJob, jobView } from "../generation/jobs.mjs";
import { submit, validateLoras } from "../generation/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { presetSampling } from "../models/sampling.mjs";
import { getResultImage } from "../results/index.mjs";
import { GatewayError } from "./resolve.mjs";

const IDLE_POLL_MS = 250;
const JOB_POLL_MS = 400;
const DEFAULT_TIMEOUT_MS = 900000;

function defaultLoraId(preset, file) {
  if (preset.channel === "thenoise") {
    return file.replace(/\.safetensors$/i, "");
  }
  if (preset.channel === "npu") {
    return (file.split("/").pop() ?? file).replace(/\.safetensors$/i, "");
  }
  return file;
}

function normalizeGatewayLoras(preset, value) {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new GatewayError(400, "loras 需要是数组");
  }
  const seen = new Set();
  const loras = value.slice(0, 50).map((item) => {
    let file;
    let id;
    let label;
    let trigger;
    let weight;
    if (typeof item === "string") {
      file = item.trim().replace(/\\/g, "/");
      id = defaultLoraId(preset, file);
      label = "";
      trigger = "";
      weight = 1;
    } else if (item !== null && typeof item === "object") {
      file = cleanText(item.file ?? item.id, 500).replace(/\\/g, "/");
      id = cleanText(item.id, 500) || defaultLoraId(preset, file);
      label = cleanText(item.label, 200);
      trigger = cleanText(item.trigger, 500);
      weight = item.weight === undefined ? 1 : Number(item.weight);
    } else {
      throw new GatewayError(400, "LoRA 条目需要是字符串或对象");
    }
    if (file === "") {
      throw new GatewayError(400, "LoRA 条目缺少文件标识");
    }
    const key = `file:${file}`;
    const idKey = `id:${id}`;
    if (seen.has(key) || seen.has(idKey)) {
      throw new GatewayError(400, `LoRA ${file} 重复选择`);
    }
    seen.add(key);
    seen.add(idKey);
    return {
      id,
      file,
      label: label === "" ? (file.split("/").pop() ?? file) : label,
      trigger,
      weight,
    };
  });
  try {
    validateLoras(preset, { loras });
  } catch (error) {
    throw new GatewayError(400, error.message);
  }
  return loras;
}

function allowedSteps(preset, requested) {
  if (Array.isArray(preset.stepsOptions) && preset.stepsOptions.length > 0) {
    return preset.stepsOptions.includes(Number(requested)) ? Number(requested) : preset.steps;
  }
  return Number.isFinite(Number(requested)) ? Math.max(1, Math.round(Number(requested))) : preset.steps;
}

async function waitForIdle(signal, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (activeJobView() !== null) {
    if (signal?.aborted) {
      throw new GatewayError(499, "客户端已断开", "cancelled");
    }
    if (Date.now() > deadline) {
      throw new GatewayError(429, "生成队列等待超时", "rate_limit_error");
    }
    await sleep(IDLE_POLL_MS);
  }
}

async function waitForJob(jobId, signal, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (signal?.aborted) {
      await cancelJob(jobId).catch(() => {});
      throw new GatewayError(499, "客户端已断开", "cancelled");
    }
    const job = jobView(jobId, null, { previews: false });
    if (job.status === "completed") {
      return job;
    }
    if (job.status === "failed") {
      throw new GatewayError(502, job.error ?? "生成失败", "upstream_error");
    }
    if (job.status === "cancelled") {
      throw new GatewayError(499, "生成已停止", "cancelled");
    }
    if (Date.now() > deadline) {
      await cancelJob(jobId).catch(() => {});
      throw new GatewayError(504, "生成超时", "timeout");
    }
    await sleep(JOB_POLL_MS);
  }
}

async function readResultImages(result) {
  const images = [];
  for (let index = 0; index < result.imageFileCount; index += 1) {
    const media = await getResultImage(result.id, index);
    if (media === null) {
      throw new GatewayError(500, "生成结果图片缺失", "server_error");
    }
    const bytes = await readFile(media.file);
    images.push({
      mime: media.mime,
      data: bytes.toString("base64"),
      resultId: result.id,
      index,
    });
  }
  return images;
}

export async function runNodeImage(target, request) {
  const preset = findPreset(target.id);
  if (preset === null) {
    throw new GatewayError(404, `模型不存在：${target.id}`);
  }
  if (preset.channel === "online") {
    throw new GatewayError(400, `节点目标不能是在线模型：${target.id}`);
  }
  if ((preset.nodeId ?? "local") !== (target.nodeId ?? "local")) {
    throw new GatewayError(404, `模型不在节点上：${target.id}`);
  }
  const width = preset.fixedSize === true ? preset.width : Math.round(Number(request.width) || preset.width);
  const height = preset.fixedSize === true ? preset.height : Math.round(Number(request.height) || preset.height);
  const references = Array.isArray(request.references)
    ? request.references.map((item) => item.data)
    : [];
  const mask = typeof request.mask === "string" ? request.mask : "";
  const count = Math.max(1, Math.min(4, Math.round(Number(request.n) || 1)));
  const seed = Number.isInteger(Number(request.seed)) ? Number(request.seed) : randomSeed();
  const loras = normalizeGatewayLoras(preset, request.loras);
  const sampling = presetSampling(preset);
  const options = {
    prompt: request.prompt,
    negativePrompt: request.negativePrompt ?? "",
    width,
    height,
    steps: allowedSteps(preset, request.steps),
    cfgScale: Number.isFinite(Number(request.cfgScale)) ? Number(request.cfgScale) : preset.cfgScale,
    seed,
    seedMode: "fixed",
    sampler: sampling.samplerEditable && typeof request.sampler === "string" && request.sampler !== ""
      ? request.sampler
      : sampling.sampler,
    scheduler: sampling.schedulerEditable && typeof request.scheduler === "string" && request.scheduler !== ""
      ? request.scheduler
      : sampling.scheduler,
    batchSize: preset.fixedBatch === true ? 1 : count,
    strength: 0.75,
    preview: false,
    autoNsfw: true,
    references,
    mode: mask !== "" ? "inpaint" : references.length > 0 ? "edits" : "generations",
    loras,
  };
  if (mask !== "") {
    options.mask = mask;
  }
  const timeout = Math.max(1000, Number(request.timeoutMs) || DEFAULT_TIMEOUT_MS);
  await waitForIdle(request.signal, timeout);
  let submitted;
  try {
    submitted = submit(preset, options);
  } catch (error) {
    if (/已有作业正在运行/.test(error.message)) {
      await waitForIdle(request.signal, timeout);
      submitted = submit(preset, options);
    } else {
      throw error;
    }
  }
  const job = await waitForJob(submitted.jobId, request.signal, timeout);
  if (job.result === null) {
    throw new GatewayError(500, "生成没有写入结果", "server_error");
  }
  return {
    images: await readResultImages(job.result),
    videos: [],
    result: job.result,
    preset,
    options,
  };
}
