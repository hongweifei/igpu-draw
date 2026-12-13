// 在线模型生成：按模型声明的输出能力调用 OpenAI 兼容的文本、图片与视频接口。
//
// 文本走 /chat/completions；图片走 /images/generations 或 /images/edits；
// 视频优先走同步 /videos/generations，再回退到 /videos 作业接口。
// 供应商地址与密钥来自统一在线模型配置，浏览器不接触密钥。

import { sleep } from "../core/util.mjs";
import { onlineModel } from "../models/online.mjs";
import { reasoningParams, reasoningText, splitContent } from "./reasoning.mjs";

const TEXT_TIMEOUT_MS = 180000;
const IMAGE_TIMEOUT_MS = 300000;
const VIDEO_TIMEOUT_MS = 600000;
const VIDEO_POLL_MS = 3000;
const MAX_MEDIA = 10;
const MAX_VIDEO_BYTES = 120 * 1024 * 1024;

function joinUrl(baseUrl, route) {
  return `${baseUrl.replace(/\/+$/, "")}/${route.replace(/^\/+/, "")}`;
}

function errorDetail(text, status) {
  let detail = text.slice(0, 500);
  try {
    const parsed = JSON.parse(text);
    detail = parsed.error?.message ?? parsed.message ?? parsed.error ?? detail;
  } catch {
    // 非 JSON 响应保留原始片段。
  }
  return `在线接口返回 ${status}：${detail}`;
}

function headersFor(provider) {
  const headers = { "Content-Type": "application/json" };
  if (provider.apiKey !== "") {
    headers.Authorization = `Bearer ${provider.apiKey}`;
  }
  return headers;
}

function authHeaders(provider) {
  return provider.apiKey === "" ? {} : { Authorization: `Bearer ${provider.apiKey}` };
}

function absoluteUrl(baseUrl, value) {
  try {
    return new URL(value).toString();
  } catch {
    return new URL(value, `${baseUrl.replace(/\/+$/, "")}/`).toString();
  }
}

function mediaHeaders(provider, url) {
  try {
    const source = new URL(provider.baseUrl);
    const target = new URL(url);
    return source.origin === target.origin ? authHeaders(provider) : {};
  } catch {
    return {};
  }
}

function cleanMedia(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  const media = [];
  for (const item of value.slice(0, MAX_MEDIA)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const mime = typeof item.mime === "string" ? item.mime.trim().toLowerCase() : "";
    const data = typeof item.data === "string" ? item.data.trim() : "";
    if (data === "" || (!mime.startsWith("image/") && !mime.startsWith("video/"))) {
      continue;
    }
    media.push({ mime, data });
  }
  return media;
}

function mediaKind(item) {
  return item.mime.startsWith("video/") ? "video" : "image";
}

function imageFromBuffer(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { mime: "image/png", data: buffer.toString("base64") };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: "image/jpeg", data: buffer.toString("base64") };
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", data: buffer.toString("base64") };
  }
  if (buffer.length >= 6 && buffer.toString("ascii", 0, 3) === "GIF") {
    return { mime: "image/gif", data: buffer.toString("base64") };
  }
  throw new Error("图片接口返回了无法识别的图片格式");
}

function parseB64(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return null;
  }
  const base64 = text.replace(/^data:[^;]+;base64,/, "");
  return imageFromBuffer(Buffer.from(base64, "base64"));
}

async function downloadMedia(url, expected, headers = {}) {
  const timeout = expected === "video" ? VIDEO_TIMEOUT_MS : IMAGE_TIMEOUT_MS;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (expected === "image") {
    return imageFromBuffer(buffer);
  }
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim() || "video/mp4";
  return { mime, data: buffer.toString("base64") };
}

function mediaContentParts(prompt, media) {
  const content = [];
  if (prompt !== "") {
    content.push({ type: "text", text: prompt });
  }
  for (const item of media) {
    const url = `data:${item.mime};base64,${item.data}`;
    content.push(mediaKind(item) === "video"
      ? { type: "video_url", video_url: { url } }
      : { type: "image_url", image_url: { url } });
  }
  return content;
}

function textFromMessage(content) {
  if (typeof content === "string") {
    return content.trim();
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => (typeof part === "string" ? part : part?.text ?? part?.content ?? ""))
    .join("")
    .trim();
}

async function generateText(provider, model, prompt, media) {
  const response = await fetch(joinUrl(provider.baseUrl, "chat/completions"), {
    method: "POST",
    headers: headersFor(provider),
    body: JSON.stringify({
      model: model.name,
      messages: [{ role: "user", content: mediaContentParts(prompt, media) }],
      temperature: 0.7,
      max_tokens: 2000,
      ...reasoningParams(model),
    }),
    signal: AbortSignal.timeout(TEXT_TIMEOUT_MS),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(errorDetail(text, response.status));
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("文本接口返回的不是 JSON");
  }
  const message = payload.choices?.[0]?.message ?? {};
  const parts = splitContent(message.content);
  const reasoning = [
    reasoningText(message.reasoning_content ?? message.reasoning ?? message.reasoning_details ?? message.thinking ?? message.analysis),
    parts.reasoning,
  ].join("").trim();
  const result = (
    parts.text
    || textFromMessage(payload.output_text ?? payload.text ?? payload.output)
  ).trim();
  if (result === "") {
    throw new Error("文本接口没有返回内容");
  }
  return {
    output: "text",
    text: result,
    ...(reasoning === "" ? {} : { reasoning }),
  };
}

function imagePayloadResult(payload) {
  const item = payload.data?.[0] ?? payload.images?.[0] ?? null;
  const direct = item?.b64_json ?? item?.base64 ?? payload.b64_json ?? payload.image;
  if (typeof direct === "string" && direct.trim() !== "") {
    return parseB64(direct);
  }
  const url = item?.url ?? item?.image_url ?? payload.url ?? payload.image_url ?? null;
  return url === null ? null : { url };
}

async function imageRequest(provider, model, prompt, media, size) {
  const images = media.filter((item) => mediaKind(item) === "image");
  if (images.length > media.length) {
    throw new Error("图片生成只接受图片输入，不接受视频输入");
  }
  if (images.length > 0) {
    const form = new FormData();
    form.append("model", model.name);
    form.append("prompt", prompt);
    form.append("size", size);
    form.append("n", "1");
    form.append("response_format", "b64_json");
    const image = images[0];
    const buffer = Buffer.from(image.data, "base64");
    form.append("image", new Blob([buffer], { type: image.mime }), "input.png");
    return {
      url: joinUrl(provider.baseUrl, "images/edits"),
      options: {
        method: "POST",
        headers: authHeaders(provider),
        body: form,
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      },
    };
  }
  return {
    url: joinUrl(provider.baseUrl, "images/generations"),
    options: {
      method: "POST",
      headers: headersFor(provider),
      body: JSON.stringify({
        model: model.name,
        prompt,
        size,
        n: 1,
        response_format: "b64_json",
      }),
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    },
  };
}

async function generateImage(provider, model, prompt, media, size) {
  const request = await imageRequest(provider, model, prompt, media, size);
  const response = await fetch(request.url, request.options);
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  if (contentType.startsWith("image/")) {
    return { output: "image", ...imageFromBuffer(Buffer.from(await response.arrayBuffer())) };
  }
  let payload;
  try {
    payload = JSON.parse(await response.text());
  } catch {
    throw new Error("图片接口返回的不是 JSON");
  }
  const result = imagePayloadResult(payload);
  if (result === null) {
    throw new Error("图片接口没有返回图片");
  }
  const imageUrl = result.url === undefined ? "" : absoluteUrl(provider.baseUrl, result.url);
  const image = result.url === undefined
    ? result
    : await downloadMedia(imageUrl, "image", mediaHeaders(provider, imageUrl));
  return { output: "image", ...image };
}

function videoPayloadResult(payload) {
  const item = payload.data?.[0] ?? payload.videos?.[0] ?? null;
  const direct = item?.b64_json ?? item?.base64 ?? payload.b64_json ?? payload.video;
  if (typeof direct === "string" && direct.trim() !== "") {
    return { mime: "video/mp4", data: direct.replace(/^data:[^;]+;base64,/, "") };
  }
  const url = item?.url ?? item?.video_url ?? payload.url ?? payload.video_url ?? payload.output?.url ?? null;
  return url === null ? null : { url };
}

async function generateVideoSync(provider, model, prompt, media, size) {
  const images = media.filter((item) => mediaKind(item) === "image");
  if (images.length > media.length) {
    throw new Error("视频生成只接受图片输入，不接受视频输入");
  }
  const response = await fetch(joinUrl(provider.baseUrl, "videos/generations"), {
    method: "POST",
    headers: headersFor(provider),
    body: JSON.stringify({
      model: model.name,
      prompt,
      size,
      seconds: 4,
    }),
    signal: AbortSignal.timeout(VIDEO_TIMEOUT_MS),
  });
  if (response.status === 404 || response.status === 405) {
    return null;
  }
  if (!response.ok) {
    throw new Error(errorDetail(await response.text(), response.status));
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.startsWith("video/")) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_VIDEO_BYTES) {
      throw new Error("视频文件过大");
    }
    return { output: "video", mime: contentType.split(";")[0], data: buffer.toString("base64") };
  }
  let payload;
  try {
    payload = JSON.parse(await response.text());
  } catch {
    throw new Error("视频接口返回的不是 JSON");
  }
  const result = videoPayloadResult(payload);
  if (result === null) {
    throw new Error("视频接口没有返回视频");
  }
  const videoUrl = result.url === undefined ? "" : absoluteUrl(provider.baseUrl, result.url);
  const video = result.url === undefined
    ? result
    : await downloadMedia(videoUrl, "video", mediaHeaders(provider, videoUrl));
  return { output: "video", ...video };
}

function videoStatus(payload) {
  return String(payload.status ?? "").toLowerCase();
}

async function generateVideoJob(provider, model, prompt, media, size) {
  const form = new FormData();
  form.append("model", model.name);
  form.append("prompt", prompt);
  form.append("size", size);
  form.append("seconds", "4");
  const reference = media.find((item) => mediaKind(item) === "image");
  if (reference !== undefined) {
    const buffer = Buffer.from(reference.data, "base64");
    form.append("input_reference", new Blob([buffer], { type: reference.mime }), "reference.png");
  }
  const created = await fetch(joinUrl(provider.baseUrl, "videos"), {
    method: "POST",
    headers: authHeaders(provider),
    body: form,
    signal: AbortSignal.timeout(VIDEO_TIMEOUT_MS),
  });
  const createdText = await created.text();
  if (!created.ok) {
    throw new Error(errorDetail(createdText, created.status));
  }
  let job;
  try {
    job = JSON.parse(createdText);
  } catch {
    throw new Error("视频作业接口返回的不是 JSON");
  }
  if (typeof job.id !== "string" || job.id === "") {
    throw new Error("视频作业没有返回标识");
  }
  const deadline = Date.now() + VIDEO_TIMEOUT_MS;
  let completed = false;
  while (Date.now() < deadline) {
    await sleep(VIDEO_POLL_MS);
    const response = await fetch(joinUrl(provider.baseUrl, `videos/${job.id}`), {
      headers: authHeaders(provider),
      signal: AbortSignal.timeout(30000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(errorDetail(text, response.status));
    }
    try {
      job = JSON.parse(text);
    } catch {
      throw new Error("视频作业状态返回的不是 JSON");
    }
    const status = videoStatus(job);
    if (status === "failed" || status === "error" || status === "cancelled") {
      throw new Error(job.error?.message ?? "视频生成失败");
    }
    if (status === "completed" || status === "succeeded" || status === "success") {
      completed = true;
      break;
    }
  }
  if (!completed) {
    throw new Error("视频生成超时");
  }
  const video = videoPayloadResult(job);
  if (video === null) {
    const response = await fetch(joinUrl(provider.baseUrl, `videos/${job.id}/content`), {
      headers: authHeaders(provider),
      signal: AbortSignal.timeout(VIDEO_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(errorDetail(await response.text(), response.status));
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_VIDEO_BYTES) {
      throw new Error("视频文件过大");
    }
    return {
      output: "video",
      mime: response.headers.get("content-type")?.split(";")[0] || "video/mp4",
      data: buffer.toString("base64"),
    };
  }
  if (video.url === undefined) {
    return { output: "video", mime: "video/mp4", ...video };
  }
  const resolvedUrl = absoluteUrl(provider.baseUrl, video.url);
  return {
    output: "video",
    ...(await downloadMedia(resolvedUrl, "video", mediaHeaders(provider, resolvedUrl))),
  };
}

async function generateVideo(provider, model, prompt, media, size) {
  const sync = await generateVideoSync(provider, model, prompt, media, size);
  return sync ?? await generateVideoJob(provider, model, prompt, media, size);
}

export async function generateOnlineModel(payload) {
  const onlineModelId = typeof payload.onlineModelId === "string" ? payload.onlineModelId.trim() : "";
  const resolved = onlineModel(onlineModelId);
  if (resolved === null) {
    throw new Error("请选择在线模型");
  }
  const model = resolved.model;
  const output = typeof payload.output === "string" ? payload.output : "";
  if (!model.output.includes(output)) {
    throw new Error("该在线模型不支持所选输出类型");
  }
  const prompt = typeof payload.prompt === "string" ? payload.prompt.trim().slice(0, 6000) : "";
  const media = cleanMedia(payload.media);
  for (const item of media) {
    if (!model.input.includes(mediaKind(item))) {
      throw new Error(`该在线模型不接受${mediaKind(item) === "image" ? "图片" : "视频"}输入`);
    }
  }
  if (prompt === "" && media.length === 0) {
    throw new Error("请填写提示词或添加输入附件");
  }
  const width = Math.round(Number(payload.width) || 1024);
  const height = Math.round(Number(payload.height) || 1024);
  if (width < 64 || height < 64 || width > 4096 || height > 4096) {
    throw new Error("输出尺寸需要在 64 到 4096 之间");
  }
  const size = `${width}x${height}`;
  if (output === "text") {
    return await generateText(resolved.provider, model, prompt, media);
  }
  if (output === "image") {
    if (prompt === "") {
      throw new Error("图片生成需要提示词");
    }
    return await generateImage(resolved.provider, model, prompt, media, size);
  }
  if (prompt === "") {
    throw new Error("视频生成需要提示词");
  }
  return await generateVideo(resolved.provider, model, prompt, media, size);
}
