// 生成结果的持久化、清单与详情。
//
// 图片与视频文件按日期保存在 data/results/users/<账号>/<年>/<月>/<日>/<id>/，结果元数据与媒体索引保存在
// SQLite。清单和详情只传输文本元数据，图片通过独立接口读取。

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { db, transaction } from "../core/database.mjs";
import { channelLabel } from "../models/catalog.mjs";
import { detectNsfw } from "./nsfw.mjs";
import { currentScope, resultsDir, scopeKey } from "../core/scopes.mjs";

const MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};
const ID_PATTERN = /^[a-f0-9-]{36}$/i;

function timingMs(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

// 保存作业与上游各自提供的耗时片段；总时长减去已知阶段，余数归入保存。
function normalizeTimings(value, totalMs) {
  if (value === null || typeof value !== "object" || Object.keys(value).length === 0) {
    return null;
  }
  const total = timingMs(totalMs);
  const queued = timingMs(value.queued);
  const downloading = timingMs(value.downloading);
  const loading = timingMs(value.loading);
  const generating = timingMs(value.generating);
  const measured = queued + downloading + loading + generating;
  return {
    queued,
    downloading,
    loading,
    generating,
    saving: Math.max(0, total - measured),
    total,
  };
}

function parseTimings(value) {
  if (typeof value !== "string" || value === "" || value === "{}") {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return normalizeTimings(parsed, parsed?.total);
  } catch {
    return null;
  }
}

function resultDay(createdAt) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error("生成结果时间不合法");
  }
  return [String(date.getUTCFullYear()), String(date.getUTCMonth() + 1).padStart(2, "0"), String(date.getUTCDate()).padStart(2, "0")];
}

function resultDirectory(id, scope = currentScope(), createdAt = null) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new Error("生成结果标识不合法");
  }
  if (createdAt === null) {
    throw new Error("缺少生成结果时间");
  }
  return path.join(resultsDir(scope), ...resultDay(createdAt), id);
}

async function pruneResultParents(directory, scope) {
  const root = resultsDir(scope);
  let current = path.dirname(directory);
  while (current.startsWith(root) && current !== root) {
    try {
      await rmdir(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

function imageMime(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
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
    nodeId: result.nodeId ?? "local",
    createdAt: result.createdAt,
    finishedAt: result.finishedAt,
    durationMs: result.durationMs,
    timings: result.timings ?? null,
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

function rowToResult(row, media) {
  const images = [];
  const videos = [];
  for (const item of media) {
    const value = {
      kind: item.kind,
      file: item.file,
      mime: item.mime,
      width: item.width,
      height: item.height,
      bytes: item.bytes,
      sha256: item.sha256,
    };
    if (item.kind === "video") {
      videos.push(value);
    } else {
      images.push(value);
    }
  }
  return {
    id: row.id,
    nodeId: row.node_id ?? "local",
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    timings: parseTimings(row.timings),
    channel: row.channel,
    channelLabel: row.channel_label,
    presetId: row.preset_id,
    presetLabel: row.preset_label,
    recipe: row.recipe,
    mode: row.mode,
    modeLabel: row.mode_label,
    prompt: row.prompt,
    negativePrompt: row.negative_prompt,
    width: row.width,
    height: row.height,
    steps: row.steps,
    cfgScale: row.cfg_scale,
    seed: row.seed,
    seedMode: row.seed_mode,
    sampler: row.sampler,
    scheduler: row.scheduler,
    batchSize: row.batch_size,
    strength: row.strength,
    referenceCount: row.reference_count,
    hasMask: row.has_mask === 1,
    loras: JSON.parse(row.loras),
    favorite: row.favorite === 1,
    nsfw: row.nsfw === 1,
    private: row.private === 1,
    images,
    videos,
  };
}

function insertResult(result, scope) {
  const insert = db().prepare(`
    INSERT INTO results (
      id, scope_id, node_id, created_at, finished_at, duration_ms, timings, channel, channel_label,
      preset_id, preset_label, recipe, mode, mode_label, prompt, negative_prompt,
      width, height, steps, cfg_scale, seed, seed_mode, sampler, scheduler, batch_size,
      strength, reference_count, has_mask, loras, favorite, nsfw, private
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertMedia = db().prepare(`
    INSERT INTO result_media (result_id, kind, position, file, mime, width, height, bytes, sha256)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  transaction(() => {
    insert.run(
      result.id, scopeKey(scope), result.nodeId ?? "local", result.createdAt, result.finishedAt, result.durationMs,
      JSON.stringify(result.timings ?? {}), result.channel, result.channelLabel, result.presetId, result.presetLabel, result.recipe,
      result.mode, result.modeLabel, result.prompt, result.negativePrompt,
      result.width, result.height, result.steps, result.cfgScale, result.seed, result.seedMode,
      result.sampler, result.scheduler, result.batchSize, result.strength, result.referenceCount,
      result.hasMask ? 1 : 0, JSON.stringify(result.loras), result.favorite ? 1 : 0,
      result.nsfw ? 1 : 0, result.private ? 1 : 0,
    );
    for (const [position, image] of result.images.entries()) {
      insertMedia.run(result.id, "image", position, image.file, image.mime, image.width, image.height, image.bytes, image.sha256);
    }
    for (const [position, video] of result.videos.entries()) {
      insertMedia.run(result.id, "video", position, video.file, video.mime, video.width, video.height, video.bytes, video.sha256);
    }
  });
}

export async function saveGeneration({ channel, nodeId = null, preset, options, images, videos = [], started, finished, timings = {} }, scope = currentScope()) {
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
    const detection = normalized.autoNsfw
      ? detectNsfw({ prompt: normalized.prompt, loras: normalized.loras })
      : { nsfw: false, matches: [], reason: "disabled" };
    const completedAt = Math.max(finished, Date.now());
    const finishedAt = new Date(completedAt).toISOString();
    const durationMs = Math.max(0, completedAt - started);
    const result = {
      id,
      nodeId: nodeId ?? preset.nodeId ?? "local",
      createdAt,
      finishedAt,
      durationMs,
      timings: normalizeTimings(timings, durationMs),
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
    await rename(staging, directory);
    moved = true;
    insertResult(result, scope);
    return resultView(result);
  } catch (error) {
    await rm(moved ? directory : staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function readMedia(resultId) {
  return db().prepare(`
    SELECT kind, position, file, mime, width, height, bytes, sha256
    FROM result_media WHERE result_id = ? ORDER BY kind, position
  `).all(resultId);
}

function readResult(id, scope = currentScope(), nodeId = null) {
  const filterNode = typeof nodeId === "string" && nodeId !== "";
  const row = filterNode
    ? db().prepare(
      "SELECT * FROM results WHERE id = ? AND scope_id = ? AND node_id = ?",
    ).get(id, scopeKey(scope), nodeId)
    : db().prepare(
      "SELECT * FROM results WHERE id = ? AND scope_id = ?",
    ).get(id, scopeKey(scope));
  return row === undefined ? null : rowToResult(row, readMedia(id));
}

function allResults(scope = currentScope(), nodeId = null) {
  const owner = scopeKey(scope);
  const filterNode = typeof nodeId === "string" && nodeId !== "";
  const where = filterNode ? "scope_id = ? AND node_id = ?" : "scope_id = ?";
  const params = filterNode ? [owner, nodeId] : [owner];
  const rows = db().prepare(
    `SELECT * FROM results WHERE ${where} ORDER BY created_at DESC`,
  ).all(...params);
  if (rows.length === 0) {
    return [];
  }
  const media = db().prepare(`
    SELECT result_id, kind, position, file, mime, width, height, bytes, sha256
    FROM result_media
    WHERE result_id IN (SELECT id FROM results WHERE ${where})
    ORDER BY result_id, kind, position
  `).all(...params);
  const byResult = new Map();
  for (const item of media) {
    const list = byResult.get(item.result_id);
    if (list === undefined) {
      byResult.set(item.result_id, [item]);
    } else {
      list.push(item);
    }
  }
  return rows.map((row) => rowToResult(row, byResult.get(row.id) ?? []));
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
  nodeId = null,
} = {}) {
  const maximum = Math.min(200, Math.max(1, Number(limit) || 60));
  const start = Math.max(0, Number(offset) || 0);
  const keyword = String(q ?? "").trim().toLowerCase().slice(0, 120);
  const owner = scopeKey(currentScope());
  const base = ["scope_id = ?"];
  const baseParams = [owner];
  if (typeof nodeId === "string" && nodeId !== "") {
    base.push("node_id = ?");
    baseParams.push(nodeId);
  }
  base.push("private = ?");
  baseParams.push(scope === "private" ? 1 : 0);
  if (favorite === true) {
    base.push("favorite = 1");
  }
  if (content === "sfw") {
    base.push("nsfw = 0");
  } else if (content === "nsfw") {
    base.push("nsfw = 1");
  }
  const baseWhere = base.join(" AND ");

  const channelRows = db().prepare(`
    SELECT channel, COUNT(*) AS count FROM results WHERE ${baseWhere} GROUP BY channel
  `).all(...baseParams);
  const mediaRows = db().prepare(`
    SELECT m.kind AS kind, COUNT(*) AS count
    FROM result_media m JOIN results r ON r.id = m.result_id
    WHERE ${baseWhere.replace(/\b(scope_id|node_id|private|favorite|nsfw)\b/g, "r.$1")}
    GROUP BY m.kind
  `).all(...baseParams);
  const mediaCounts = Object.fromEntries(mediaRows.map((row) => [row.kind, row.count]));

  const filtered = [...base];
  const params = [...baseParams];
  if (keyword !== "") {
    filtered.push("(lower(prompt) LIKE ? OR lower(negative_prompt) LIKE ? OR lower(preset_id) LIKE ? OR lower(preset_label) LIKE ? OR lower(channel_label) LIKE ? OR lower(mode_label) LIKE ? OR lower(id) LIKE ?)");
    const value = `%${keyword}%`;
    params.push(value, value, value, value, value, value, value);
  }
  if (media === "image") {
    filtered.push("EXISTS (SELECT 1 FROM result_media m WHERE m.result_id = id AND m.kind = 'image')");
  } else if (media === "video") {
    filtered.push("EXISTS (SELECT 1 FROM result_media m WHERE m.result_id = id AND m.kind = 'video')");
  }
  if (channel !== "all" && channel !== "") {
    filtered.push("channel = ?");
    params.push(channel);
  }
  const filteredWhere = filtered.join(" AND ");
  const total = db().prepare(`SELECT COUNT(*) AS count FROM results WHERE ${filteredWhere}`).get(...params).count;
  const mediaTotal = db().prepare(`
    SELECT COUNT(*) AS count FROM result_media m JOIN results r ON r.id = m.result_id
    WHERE ${filteredWhere.replace(/\b(scope_id|node_id|private|favorite|nsfw)\b/g, "r.$1")}
  `).get(...params).count;
  const order = sort === "oldest"
    ? "created_at ASC"
    : sort === "duration"
      ? "duration_ms DESC, created_at DESC"
      : sort === "resolution"
        ? "(width * height) DESC, created_at DESC"
        : "created_at DESC";
  const rows = db().prepare(`
    SELECT * FROM results WHERE ${filteredWhere}
    ORDER BY ${order}
    LIMIT ? OFFSET ?
  `).all(...params, maximum, start);
  const mediaByResult = new Map();
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    const items = db().prepare(`
      SELECT result_id, kind, position, file, mime, width, height, bytes, sha256
      FROM result_media WHERE result_id IN (${placeholders}) ORDER BY result_id, kind, position
    `).all(...rows.map((row) => row.id));
    for (const item of items) {
      const list = mediaByResult.get(item.result_id);
      if (list === undefined) {
        mediaByResult.set(item.result_id, [item]);
      } else {
        list.push(item);
      }
    }
  }

  return {
    items: rows.map((row) => resultView(rowToResult(row, mediaByResult.get(row.id) ?? []))),
    total,
    mediaTotal,
    offset: start,
    limit: maximum,
    nextOffset: start + rows.length < total ? start + rows.length : null,
    facets: {
      media: {
        all: (mediaCounts.image ?? 0) + (mediaCounts.video ?? 0),
        image: mediaCounts.image ?? 0,
        video: mediaCounts.video ?? 0,
      },
      channels: channelRows
        .map((row) => ({ id: row.channel, label: channelLabel(row.channel), count: row.count }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    },
  };
}

export async function getResult(id, nodeId = null) {
  const result = readResult(id, currentScope(), nodeId);
  return result === null ? null : resultView(result);
}

function resultMedia(id, index, key, nodeId = null) {
  const result = readResult(id, currentScope(), nodeId);
  const position = Number(index);
  const list = result === null ? [] : result[key];
  if (!Number.isInteger(position) || position < 0 || position >= list.length) {
    return null;
  }
  const item = list[position];
  const file = path.join(resultDirectory(id, currentScope(), result.createdAt), item.file);
  if (!existsSync(file)) {
    return null;
  }
  return { file, mime: item.mime, bytes: item.bytes };
}

export async function getResultImage(id, index, nodeId = null) {
  return resultMedia(id, index, "images", nodeId);
}

export async function getResultVideo(id, index, nodeId = null) {
  return resultMedia(id, index, "videos", nodeId);
}

export function writeResultImage(response, image) {
  response.writeHead(200, {
    "content-type": image.mime,
    "content-length": image.bytes,
    "cache-control": "public, max-age=31536000, immutable",
  });
  createReadStream(image.file).on("error", () => response.destroy()).pipe(response);
}

export async function setResultFlags(id, values, nodeId = null) {
  const result = readResult(id, currentScope(), nodeId);
  if (result === null) {
    return null;
  }
  if (typeof values.nsfw === "boolean") {
    result.nsfw = values.nsfw;
    db().prepare("UPDATE results SET nsfw = ? WHERE id = ? AND scope_id = ?")
      .run(values.nsfw ? 1 : 0, id, scopeKey(currentScope()));
  }
  if (typeof values.private === "boolean") {
    result.private = values.private;
    db().prepare("UPDATE results SET private = ? WHERE id = ? AND scope_id = ?")
      .run(values.private ? 1 : 0, id, scopeKey(currentScope()));
  }
  return resultView(result);
}

export async function reclassifyResult(id, nodeId = null) {
  const result = readResult(id, currentScope(), nodeId);
  if (result === null) {
    return null;
  }
  const detection = detectNsfw({ prompt: result.prompt, loras: result.loras });
  result.nsfw = detection.nsfw === true;
  db().prepare("UPDATE results SET nsfw = ? WHERE id = ? AND scope_id = ?")
    .run(result.nsfw ? 1 : 0, id, scopeKey(currentScope()));
  return resultView(result);
}

export async function setFavorite(id, favorite, nodeId = null) {
  const result = readResult(id, currentScope(), nodeId);
  if (result === null) {
    return null;
  }
  result.favorite = favorite === true;
  db().prepare("UPDATE results SET favorite = ? WHERE id = ? AND scope_id = ?")
    .run(result.favorite ? 1 : 0, id, scopeKey(currentScope()));
  return resultView(result);
}

export async function deleteResult(id, scope = currentScope(), nodeId = null) {
  const result = readResult(id, scope, nodeId);
  if (result === null) {
    return false;
  }
  const directory = resultDirectory(id, scope, result.createdAt);
  await rm(directory, { recursive: true, force: true });
  await pruneResultParents(directory, scope);
  db().prepare("DELETE FROM results WHERE id = ? AND scope_id = ?").run(id, scopeKey(scope));
  return true;
}

export async function deleteScopeResults(scope) {
  const owner = scopeKey(scope);
  const rows = db().prepare(
    "SELECT id, created_at FROM results WHERE scope_id = ?",
  ).all(owner);
  for (const row of rows) {
    await rm(resultDirectory(row.id, scope, row.created_at), { recursive: true, force: true });
  }
  await rm(resultsDir(scope), { recursive: true, force: true });
  transaction((database) => {
    database.prepare("DELETE FROM results WHERE scope_id = ?").run(owner);
  });
  return rows.length;
}

export async function clearResults(scope = "all", nodeId = null) {
  const active = currentScope();
  const all = allResults(active, nodeId);
  const targets = all.filter((result) => {
    if (scope === "private") {
      return result.private === true;
    }
    if (scope === "public") {
      return result.private !== true;
    }
    return true;
  });
  const directories = [];
  for (const result of targets) {
    const directory = resultDirectory(result.id, active, result.createdAt);
    directories.push(directory);
    await rm(directory, { recursive: true, force: true });
  }
  for (const directory of directories) {
    await pruneResultParents(directory, active);
  }
  transaction((database) => {
    const remove = database.prepare("DELETE FROM results WHERE id = ? AND scope_id = ?");
    for (const result of targets) {
      remove.run(result.id, scopeKey(active));
    }
  });
  return targets.length;
}

export function queueSaveGeneration(entry, scope = currentScope()) {
  return saveGeneration(entry, scope);
}
