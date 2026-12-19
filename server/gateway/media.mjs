// 网关的图片与视频目标：节点作业或在线模型，统一返回可写回的媒体。

import { mediaKind } from "../core/media.mjs";
import { randomSeed } from "../core/util.mjs";
import { generateOnlineModel } from "../generation/online.mjs";
import { onlineModel } from "../models/online.mjs";
import { findPreset } from "../models/catalog.mjs";
import { saveGeneration } from "../results/save.mjs";
import { GatewayError } from "./resolve.mjs";
import { runNodeImage } from "./node.mjs";

const MAX_COUNT = 4;

export function mediaUrl(origin, item, kind) {
  return `${origin}/v1/media/${encodeURIComponent(item.resultId)}/${kind}/${item.index}`;
}

function parseSize(value) {
  if (typeof value !== "string" || value.trim() === "") {
    return { width: null, height: null };
  }
  const match = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(value.trim());
  if (match === null) {
    throw new GatewayError(400, "size 需要是 1024x1024 这样的格式");
  }
  return { width: Number(match[1]), height: Number(match[2]) };
}

function requestLoras(value) {
  if (value === undefined || value === null || value === "") {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // 统一转换为下面的格式错误。
    }
  }
  throw new GatewayError(400, "loras 需要是 JSON 数组");
}

function requestFromBody(body, output) {
  if (body === null || typeof body !== "object") {
    throw new GatewayError(400, "请求体需要是 JSON 对象");
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt === "") {
    throw new GatewayError(400, "prompt 不能为空");
  }
  const size = parseSize(body.size);
  const count = Math.max(1, Math.min(MAX_COUNT, Math.round(Number(body.n) || 1)));
  const references = Array.isArray(body.references) ? body.references : [];
  return {
    output,
    prompt,
    negativePrompt: typeof body.negative_prompt === "string" ? body.negative_prompt : "",
    width: size.width,
    height: size.height,
    n: count,
    seed: Number.isInteger(Number(body.seed)) ? Number(body.seed) : randomSeed(),
    cfgScale: Number.isFinite(Number(body.cfg_scale)) ? Number(body.cfg_scale) : undefined,
    steps: Number.isFinite(Number(body.steps)) ? Number(body.steps) : undefined,
    sampler: typeof body.sampler === "string" ? body.sampler.trim().slice(0, 80) : "",
    scheduler: typeof body.scheduler === "string" ? body.scheduler.trim().slice(0, 80) : "",
    references,
    mask: typeof body.mask === "string" ? body.mask : "",
    loras: requestLoras(body.loras),
    timeoutMs: Number(body.timeout_ms) || undefined,
  };
}

function onlinePreset(resolved) {
  const id = `online:${resolved.model.id}`;
  return findPreset(id) ?? {
    id,
    label: `${resolved.model.label}（${resolved.provider.name}）`,
    recipe: "online",
    channel: "online",
    online: {
      modelId: resolved.model.id,
      output: resolved.model.output.includes("image") ? "image" : "video",
      providerId: resolved.provider.id,
      providerName: resolved.provider.name,
    },
  };
}

async function runOnlineTarget(target, request, output) {
  if (request.loras.length > 0) {
    throw new GatewayError(400, "在线模型不支持 LoRA");
  }
  const resolved = onlineModel(target.id);
  if (resolved === null) {
    throw new GatewayError(404, `在线模型不存在：${target.id}`);
  }
  if (!resolved.model.output.includes(output)) {
    throw new GatewayError(400, `在线模型 ${resolved.model.label} 不支持输出${output === "image" ? "图片" : "视频"}`);
  }
  if (!resolved.model.input.includes("text")) {
    throw new GatewayError(400, `在线模型 ${resolved.model.label} 不接受文本输入`);
  }
  for (const item of request.references) {
    const kind = mediaKind(item);
    if (!resolved.model.input.includes(kind)) {
      throw new GatewayError(400, `在线模型 ${resolved.model.label} 不接受${kind === "image" ? "图片" : "视频"}输入`);
    }
  }
  if (output === "video" && request.references.some((item) => mediaKind(item) === "video")) {
    throw new GatewayError(400, "视频生成只接受图片参考");
  }
  const imageCount = request.references.filter((item) => mediaKind(item) === "image").length;
  const configuredLimit = resolved.model.referenceLimit ?? (resolved.model.input.includes("image") ? 1 : 0);
  const referenceLimit = output === "video" ? Math.min(1, configuredLimit) : configuredLimit;
  if (imageCount > referenceLimit) {
    throw new GatewayError(400, `在线模型 ${resolved.model.label} 最多接收 ${referenceLimit} 张参考图`, "invalid_request_error");
  }
  const width = Number(request.width) || 1024;
  const height = Number(request.height) || 1024;
  const started = Date.now();
  const generated = [];
  for (let index = 0; index < request.n; index += 1) {
    const result = await generateOnlineModel({
      onlineModelId: resolved.model.id,
      output,
      prompt: request.prompt,
      width,
      height,
      media: request.references,
    });
    generated.push(result);
  }
  const preset = onlinePreset(resolved);
  const options = {
    prompt: request.prompt,
    negativePrompt: request.negativePrompt,
    width,
    height,
    steps: 1,
    cfgScale: 1,
    seed: request.seed,
    seedMode: "fixed",
    sampler: "",
    scheduler: "",
    batchSize: request.n,
    strength: 0,
    preview: false,
    autoNsfw: true,
    references: request.references.map((item) => item.data),
    mode: request.references.length > 0 ? "edits" : "generations",
    loras: [],
  };
  const images = generated.filter((item) => item.output === "image").map((item) => item.data);
  const videos = generated.filter((item) => item.output === "video").map((item) => ({
    mime: item.mime,
    data: item.data,
  }));
  if (output === "image" && images.length !== request.n) {
    throw new GatewayError(502, "在线模型没有返回足够数量的图片", "upstream_error");
  }
  if (output === "video" && videos.length === 0) {
    throw new GatewayError(502, "在线模型没有返回视频", "upstream_error");
  }
  const generatedAt = Date.now();
  const saved = await saveGeneration({
    channel: "online",
    preset,
    options,
    images,
    videos,
    started,
    timings: (completedAt) => {
      const generating = Math.max(0, generatedAt - started);
      const saving = Math.max(0, completedAt - generatedAt);
      const segments = [];
      if (generating > 0) {
        segments.push({ stage: "generating", durationMs: generating });
      }
      if (saving > 0) {
        segments.push({ stage: "saving", durationMs: saving });
      }
      return { total: Math.max(0, completedAt - started), segments };
    },
  });
  const media = output === "image"
    ? images.map((data, index) => ({
        mime: generated[index].mime,
        data,
        resultId: saved.id,
        index,
      }))
    : videos.map((video, index) => ({
        mime: video.mime,
        data: video.data,
        resultId: saved.id,
        index,
      }));
  return { media, result: saved, preset, options };
}

export async function routeMedia(route, body, output) {
  const request = requestFromBody(body, output);
  const inputKinds = new Set(request.references.map((item) => mediaKind(item)));
  if (!route.input.includes("text")) {
    throw new GatewayError(400, `路由 ${route.id} 不接受文本输入`);
  }
  for (const kind of inputKinds) {
    if (!route.input.includes(kind)) {
      throw new GatewayError(400, `路由 ${route.id} 不接受${kind === "image" ? "图片" : "视频"}输入`);
    }
  }
  const errors = [];
  for (const target of route.targets) {
    try {
      if (target.kind === "node") {
        if (output !== "image") {
          throw new GatewayError(400, "节点目标只支持图片输出");
        }
        const result = await runNodeImage(target, request);
        return { media: result.images, result: result.result, preset: result.preset, options: result.options };
      }
      return await runOnlineTarget(target, request, output);
    } catch (error) {
      if (route.targets.length === 1) {
        throw error;
      }
      errors.push(`${target.id}：${error.message}`);
    }
  }
  throw new GatewayError(502, `所有目标均失败：${errors.join("；")}`, "upstream_error");
}
