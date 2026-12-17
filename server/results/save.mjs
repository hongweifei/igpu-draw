// 生成结果落盘：把本次生成的图片与视频写入临时目录，再原子移动到结果目录。
//
// 媒体文件先完整写入 .tmp 暂存目录，成功后才 rename 到正式位置；任何一步
// 失败都会清理暂存内容，不留下半成品结果。

import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { channelLabel } from "../models/channels.mjs";
import { detectNsfw } from "./nsfw.mjs";
import { currentScope } from "../core/scopes.mjs";
import { decodeMedia, imageDimensions, imageMime, videoFormat } from "./media.mjs";
import { insertResult, resultDirectory } from "./store.mjs";
import { normalizeOptions, normalizeTimings, resultView } from "./view.mjs";

const MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};

function detectResultNsfw(normalized) {
  return normalized.autoNsfw
    ? detectNsfw({ prompt: normalized.prompt, loras: normalized.loras })
    : { nsfw: false, matches: [], reason: "disabled" };
}

export function detectOptionsNsfw(options) {
  return detectResultNsfw(normalizeOptions(options)).nsfw === true;
}

export async function saveGeneration({ channel, nodeId = null, preset, options, images, videos = [], started, timings }, scope = currentScope()) {
  const id = randomUUID();
  const createdAt = new Date(started).toISOString();
  const normalized = normalizeOptions(options);
  const directory = resultDirectory(id, scope, createdAt);
  const parent = path.dirname(directory);
  const staging = path.join(parent, `.tmp-${id}`);
  await mkdir(parent, { recursive: true });
  await mkdir(staging, { recursive: true });
  let moved = false;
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
    const detection = detectResultNsfw(normalized);
    await rename(staging, directory);
    moved = true;
    const completedAt = Math.max(started, Date.now());
    const finishedAt = new Date(completedAt).toISOString();
    const durationMs = Math.max(0, completedAt - started);
    const rawTimings = typeof timings === "function" ? timings(completedAt) : timings;
    const normalizedTimings = normalizeTimings(rawTimings, durationMs);
    const result = {
      id,
      nodeId: nodeId ?? preset.nodeId ?? "local",
      createdAt,
      finishedAt,
      durationMs: normalizedTimings?.total ?? durationMs,
      timings: normalizedTimings,
      channel,
      channelLabel: channelLabel(channel),
      presetId: preset.id,
      presetLabel: preset.label,
      recipe: preset.recipe ?? "",
      mode: normalized.mode,
      modeLabel: preset.online?.output === "video"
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
    insertResult(result, scope);
    return resultView(result);
  } catch (error) {
    await rm(moved ? directory : staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
