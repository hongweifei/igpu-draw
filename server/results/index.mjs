// 生成结果的持久化、清单与详情。
//
// 每次生成写入 results/<id>/：图片文件与 result.json。图片通过独立接口读取，
// 清单和详情只传输文本元数据。结果目录按创建时间倒序，收藏状态保存在
// result.json 的 favorite 字段中。

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { channelLabel } from "../models/catalog.mjs";
import { detectNsfw } from "./nsfw.mjs";
import { currentScope, resultsDir, scopeKey as cacheScopeKey } from "../core/scopes.mjs";

const RESULT_FILE = "result.json";
const MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};
const ID_PATTERN = /^[a-f0-9-]{36}$/i;
const metadataCache = new Map();
let writeChain = Promise.resolve();

function resultDirectory(id, scope = currentScope()) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new Error("生成结果标识不合法");
  }
  return path.join(resultsDir(scope), id);
}

function cacheKey(id, scope) {
  return `${cacheScopeKey(scope)}:${id}`;
}

function imageMime(buffer) {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer.toString("ascii", 1, 4) === "PNG"
  ) {
    return { ext: ".png", mime: "image/png" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { ext: ".webp", mime: "image/webp" };
  }
  return { ext: ".png", mime: "image/png" };
}

function imageDimensions(buffer, mime) {
  if (mime === "image/png" && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker >= 0xc0 && marker <= 0xc3) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      const length = buffer.readUInt16BE(offset + 2);
      if (length <= 0) {
        break;
      }
      offset += 2 + length;
    }
  }
  return { width: 0, height: 0 };
}

function decodeMedia(value) {
  const text = typeof value === "string" ? value : "";
  const base64 = text.replace(/^data:[^;]+;base64,/, "").trim();
  if (base64 === "") {
    throw new Error("生成结果包含空媒体");
  }
  return Buffer.from(base64, "base64");
}

function videoFormat(mime) {
  if (mime === "video/webm") {
    return { ext: ".webm", mime: "video/webm" };
  }
  if (mime === "video/quicktime") {
    return { ext: ".mov", mime: "video/quicktime" };
  }
  return { ext: ".mp4", mime: "video/mp4" };
}

function normalizeOptions(options) {
  return {
    prompt: typeof options.prompt === "string" ? options.prompt : "",
    negativePrompt: typeof options.negativePrompt === "string" ? options.negativePrompt : "",
    width: Number(options.width) || 0,
    height: Number(options.height) || 0,
    steps: Number(options.steps) || 0,
    cfgScale: Number(options.cfgScale) || 0,
    seed: Number(options.seed) || 0,
    seedMode: options.seedMode === "random" ? "random" : "fixed",
    sampler: typeof options.sampler === "string" ? options.sampler : "",
    scheduler: typeof options.scheduler === "string" ? options.scheduler : "",
    batchSize: Number(options.batchSize) || 1,
    strength: Number(options.strength) || 0,
    mode: typeof options.mode === "string" ? options.mode : "generations",
    referenceCount: Array.isArray(options.references) ? options.references.length : 0,
    hasMask: typeof options.mask === "string" && options.mask !== "",
    autoNsfw: options.autoNsfw !== false,
    loras: Array.isArray(options.loras)
      ? options.loras.map((item) => ({
          id: typeof item.id === "string" ? item.id : "",
          file: typeof item.file === "string" ? item.file : "",
          label: typeof item.label === "string" ? item.label : "",
          trigger: typeof item.trigger === "string" ? item.trigger : "",
          weight: Number(item.weight) || 1,
        }))
      : [],
  };
}

function publicImage(id, image, index) {
  return {
    index,
    kind: "image",
    url: `/api/results/${id}/image/${index}`,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    mime: image.mime,
  };
}

function publicVideo(id, video, index) {
  return {
    index,
    kind: "video",
    url: `/api/results/${id}/video/${index}`,
    width: video.width,
    height: video.height,
    bytes: video.bytes,
    mime: video.mime,
  };
}

export function resultView(result) {
  const videos = Array.isArray(result.videos) ? result.videos : [];
  const media = [
    ...result.images.map((image, index) => publicImage(result.id, image, index)),
    ...videos.map((video, index) => publicVideo(result.id, video, index)),
  ];
  return {
    id: result.id,
    createdAt: result.createdAt,
    finishedAt: result.finishedAt,
    durationMs: result.durationMs,
    channel: result.channel,
    channelLabel: result.channelLabel,
    presetId: result.presetId,
    presetLabel: result.presetLabel,
    recipe: result.recipe,
    mode: result.mode,
    modeLabel: result.modeLabel,
    prompt: result.prompt,
    negativePrompt: result.negativePrompt,
    width: result.width,
    height: result.height,
    steps: result.steps,
    cfgScale: result.cfgScale,
    seed: result.seed,
    seedMode: result.seedMode,
    sampler: result.sampler,
    scheduler: result.scheduler,
    batchSize: result.batchSize,
    strength: result.strength,
    referenceCount: result.referenceCount,
    hasMask: result.hasMask,
    loras: result.loras,
    favorite: result.favorite === true,
    nsfw: result.nsfw === true,
    private: result.private === true,
    imageCount: media.length,
    imageFileCount: result.images.length,
    videoCount: videos.length,
    images: media,
  };
}

async function writeJsonAtomic(file, value) {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function saveGeneration({ channel, preset, options, images, videos = [], started, finished }, scope = currentScope()) {
  const id = randomUUID();
  const createdAt = new Date(started).toISOString();
  const finishedAt = new Date(finished).toISOString();
  const normalized = normalizeOptions(options);
  const root = resultsDir(scope);
  const directory = resultDirectory(id, scope);
  const staging = path.join(root, `.tmp-${id}`);
  await mkdir(root, { recursive: true });
  await mkdir(staging, { recursive: true });
  try {
    const savedImages = [];
    for (const [index, base64] of images.entries()) {
      const buffer = decodeMedia(base64);
      const format = imageMime(buffer);
      const dimensions = imageDimensions(buffer, format.mime);
      const file = `image-${index}${format.ext}`;
      await writeFile(path.join(staging, file), buffer);
      savedImages.push({
        file,
        mime: format.mime,
        width: dimensions.width,
        height: dimensions.height,
        bytes: buffer.length,
        sha256: createHash("sha256").update(buffer).digest("hex"),
      });
    }
    const savedVideos = [];
    for (const [index, video] of videos.entries()) {
      const buffer = decodeMedia(video.data);
      const format = videoFormat(video.mime);
      const file = `video-${index}${format.ext}`;
      await writeFile(path.join(staging, file), buffer);
      savedVideos.push({
        file,
        mime: format.mime,
        width: 0,
        height: 0,
        bytes: buffer.length,
        sha256: createHash("sha256").update(buffer).digest("hex"),
      });
    }
    const detection = normalized.autoNsfw
      ? detectNsfw({ prompt: normalized.prompt, loras: normalized.loras })
      : { nsfw: false, matches: [], reason: "disabled" };
    const result = {
      version: 1,
      id,
      createdAt,
      finishedAt,
      durationMs: Math.max(0, finished - started),
      channel,
      channelLabel: channelLabel(channel),
      presetId: preset.id,
      presetLabel: preset.label,
      recipe: preset.recipe,
      mode: normalized.mode,
      modeLabel: preset.external?.output === "video"
        ? (normalized.mode === "edits" ? "图生视频" : "文生视频")
        : MODE_LABELS[normalized.mode] ?? normalized.mode,
      prompt: normalized.prompt,
      negativePrompt: normalized.negativePrompt,
      width: normalized.width,
      height: normalized.height,
      steps: normalized.steps,
      cfgScale: normalized.cfgScale,
      seed: normalized.seed,
      seedMode: normalized.seedMode,
      sampler: normalized.sampler,
      scheduler: normalized.scheduler,
      batchSize: normalized.batchSize,
      strength: normalized.strength,
      referenceCount: normalized.referenceCount,
      hasMask: normalized.hasMask,
      loras: normalized.loras,
      favorite: false,
      nsfw: detection.nsfw === true,
      private: false,
      images: savedImages,
      videos: savedVideos,
    };
    await writeFile(path.join(staging, RESULT_FILE), `${JSON.stringify(result, null, 2)}\n`, "utf8");
    await rename(staging, directory);
    metadataCache.set(cacheKey(id, scope), result);
    return resultView(result);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function readResult(id, scope = currentScope()) {
  const directory = resultDirectory(id, scope);
  const file = path.join(directory, RESULT_FILE);
  let info;
  try {
    info = await stat(file);
  } catch {
    return null;
  }
  const cached = metadataCache.get(cacheKey(id, scope));
  if (cached !== undefined && cached.finishedAt !== undefined) {
    // 收藏状态变化后缓存由 setFavorite 更新；这里只按存在性使用。
    const result = cached;
    return result;
  }
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return null;
  }
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    return null;
  }
  if (result === null || typeof result !== "object" || !Array.isArray(result.images)) {
    return null;
  }
  if (!Array.isArray(result.videos)) {
    result.videos = [];
  }
  if (typeof result.nsfw !== "boolean") {
    result.nsfw = detectNsfw({ prompt: result.prompt, loras: result.loras }).nsfw;
  }
  metadataCache.set(cacheKey(id, scope), result);
  return result;
}

async function allResults(scope = currentScope()) {
  let entries;
  try {
    entries = await readdir(resultsDir(scope), { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || !ID_PATTERN.test(entry.name)) {
      continue;
    }
    const result = await readResult(entry.name, scope);
    if (result !== null) {
      results.push(result);
    }
  }
  results.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  return results;
}

export async function listResults({
  limit = 60,
  offset = 0,
  q = "",
  favorite = null,
  scope = "public",
  content = "all",
  media = "all",
  channel = "all",
  sort = "newest",
} = {}) {
  const maximum = Math.min(200, Math.max(1, Number(limit) || 60));
  const start = Math.max(0, Number(offset) || 0);
  const keyword = String(q ?? "").trim().toLowerCase().slice(0, 120);
  const privateOnly = scope === "private";
  const all = await allResults();
  const scoped = all.filter((item) => (item.private === true) === privateOnly);
  const favoriteOnly = favorite === true ? scoped.filter((item) => item.favorite === true) : scoped;
  const contentOnly = content === "sfw"
    ? favoriteOnly.filter((item) => item.nsfw !== true)
    : content === "nsfw"
      ? favoriteOnly.filter((item) => item.nsfw === true)
      : favoriteOnly;

  const channelCounts = new Map();
  let imageCount = 0;
  let videoCount = 0;
  for (const result of contentOnly) {
    channelCounts.set(result.channel, (channelCounts.get(result.channel) ?? 0) + 1);
    for (const item of result.images) {
      if (item.kind === "video" || item.mime?.startsWith("video/")) {
        videoCount += 1;
      } else {
        imageCount += 1;
      }
    }
  }

  const searched = keyword === ""
    ? contentOnly
    : contentOnly.filter((result) => {
        const text = [
          result.prompt,
          result.negativePrompt,
          result.presetLabel,
          result.presetId,
          result.channelLabel,
          result.modeLabel,
          result.id,
        ].join(" ").toLowerCase();
        return text.includes(keyword);
      });
  const mediaOnly = media === "image"
    ? searched.filter((result) => result.images.some((item) => item.kind !== "video" && !item.mime?.startsWith("video/")))
    : media === "video"
      ? searched.filter((result) => result.images.some((item) => item.kind === "video" || item.mime?.startsWith("video/")))
      : searched;
  const channelOnly = channel === "all" || channel === ""
    ? mediaOnly
    : mediaOnly.filter((result) => result.channel === channel);

  const sorted = channelOnly.slice().sort((left, right) => {
    if (sort === "oldest") {
      return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    }
    if (sort === "duration") {
      return (Number(right.durationMs) || 0) - (Number(left.durationMs) || 0);
    }
    if (sort === "resolution") {
      const difference = (Number(right.width) || 0) * (Number(right.height) || 0)
        - (Number(left.width) || 0) * (Number(left.height) || 0);
      return difference !== 0 ? difference : new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
    }
    return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
  });
  const slice = sorted.slice(start, start + maximum);
  const mediaTotal = sorted.reduce((sum, result) => sum + result.images.length, 0);
  return {
    items: slice.map(resultView),
    total: sorted.length,
    mediaTotal,
    offset: start,
    limit: maximum,
    nextOffset: start + slice.length < sorted.length ? start + slice.length : null,
    facets: {
      media: { all: imageCount + videoCount, image: imageCount, video: videoCount },
      channels: [...channelCounts.entries()]
        .map(([id, count]) => ({ id, label: channelLabel(id), count }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    },
  };
}

export async function getResult(id) {
  const result = await readResult(id);
  return result === null ? null : resultView(result);
}

async function resultMedia(id, index, key) {
  const result = await readResult(id);
  const position = Number(index);
  const list = result === null ? [] : result[key];
  if (!Number.isInteger(position) || position < 0 || position >= list.length) {
    return null;
  }
  const item = list[position];
  const file = path.join(resultDirectory(id), item.file);
  if (!existsSync(file)) {
    return null;
  }
  return { file, mime: item.mime, bytes: item.bytes };
}

export async function getResultImage(id, index) {
  return await resultMedia(id, index, "images");
}

export async function getResultVideo(id, index) {
  return await resultMedia(id, index, "videos");
}

export function writeResultImage(response, image) {
  response.writeHead(200, {
    "content-type": image.mime,
    "content-length": image.bytes,
    "cache-control": "public, max-age=31536000, immutable",
  });
  createReadStream(image.file).on("error", () => response.destroy()).pipe(response);
}

export async function setResultFlags(id, values) {
  const result = await readResult(id);
  if (result === null) {
    return null;
  }
  if (typeof values.nsfw === "boolean") {
    result.nsfw = values.nsfw;
  }
  if (typeof values.private === "boolean") {
    result.private = values.private;
  }
  await mkdir(resultsDir(), { recursive: true });
  await writeJsonAtomic(path.join(resultDirectory(id), RESULT_FILE), result);
  metadataCache.set(cacheKey(id, currentScope()), result);
  return resultView(result);
}

export async function reclassifyResult(id) {
  const result = await readResult(id);
  if (result === null) {
    return null;
  }
  const detection = detectNsfw({ prompt: result.prompt, loras: result.loras });
  result.nsfw = detection.nsfw === true;
  await mkdir(resultsDir(), { recursive: true });
  await writeJsonAtomic(path.join(resultDirectory(id), RESULT_FILE), result);
  metadataCache.set(cacheKey(id, currentScope()), result);
  return resultView(result);
}

export async function setFavorite(id, favorite) {
  const result = await readResult(id);
  if (result === null) {
    return null;
  }
  result.favorite = favorite === true;
  await mkdir(resultsDir(), { recursive: true });
  await writeJsonAtomic(path.join(resultDirectory(id), RESULT_FILE), result);
  metadataCache.set(cacheKey(id, currentScope()), result);
  return resultView(result);
}

export async function deleteResult(id, scope = currentScope()) {
  const directory = resultDirectory(id, scope);
  const result = await readResult(id, scope);
  if (result === null) {
    return false;
  }
  await rm(directory, { recursive: true, force: true });
  metadataCache.delete(cacheKey(id, scope));
  return true;
}

export async function clearResults(scope = "all") {
  const active = currentScope();
  const all = await allResults(active);
  const targets = all.filter((result) => {
    if (scope === "private") {
      return result.private === true;
    }
    if (scope === "public") {
      return result.private !== true;
    }
    return true;
  });
  let removed = 0;
  for (const result of targets) {
    await rm(resultDirectory(result.id, active), { recursive: true, force: true });
    metadataCache.delete(cacheKey(result.id, active));
    removed += 1;
  }
  return removed;
}

// 供生成作业串行保存，避免同一进程内结果写入互相覆盖。
export function queueSaveGeneration(entry, scope = currentScope()) {
  const operation = writeChain.then(() => saveGeneration(entry, scope));
  writeChain = operation.catch(() => {});
  return operation;
}
