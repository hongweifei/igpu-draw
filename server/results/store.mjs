// 生成结果存储：目录布局、数据库写入与读取映射。
//
// 图片与视频文件按日期保存在 data/results/users/<账号>/<年>/<月>/<日>/<id>/，
// 结果元数据与媒体索引保存在 SQLite。

import path from "node:path";
import { rmdir } from "node:fs/promises";
import { db, transaction } from "../core/database.mjs";
import { currentScope, resultsDir, scopeKey } from "../core/scopes.mjs";
import { rowToResult } from "./view.mjs";

const ID_PATTERN = /^[a-f0-9-]{36}$/i;

function resultDay(createdAt) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    throw new Error("生成结果时间不合法");
  }
  return [String(date.getUTCFullYear()), String(date.getUTCMonth() + 1).padStart(2, "0"), String(date.getUTCDate()).padStart(2, "0")];
}

export function resultDirectory(id, scope = currentScope(), createdAt = null) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) {
    throw new Error("生成结果标识不合法");
  }
  if (createdAt === null) {
    throw new Error("缺少生成结果时间");
  }
  return path.join(resultsDir(scope), ...resultDay(createdAt), id);
}

export async function pruneResultParents(directory, scope) {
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

export function insertResult(result, scope) {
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

function readMedia(resultId) {
  return db().prepare(`
    SELECT kind, position, file, mime, width, height, bytes, sha256
    FROM result_media WHERE result_id = ? ORDER BY kind, position
  `).all(resultId);
}

export function readResult(id, scope = currentScope(), nodeId = null) {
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

export function allResults(scope = currentScope(), nodeId = null) {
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
