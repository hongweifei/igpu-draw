// 生成结果清单、详情与标记维护。
//
// 文件布局与数据库映射在 store.mjs，视图结构在 view.mjs，落盘在 save.mjs。
// 清单和详情只传输文本元数据，图片通过独立接口读取。

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { db, transaction } from "../core/database.mjs";
import { channelLabel } from "../models/channels.mjs";
import { detectNsfw } from "./nsfw.mjs";
import { currentScope, resultsDir, scopeKey } from "../core/scopes.mjs";
import { allResults, pruneResultParents, readResult, resultDirectory } from "./store.mjs";
import { resultView, rowToResult } from "./view.mjs";

function timeBoundary(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return "";
  }
  const time = Date.parse(text);
  return Number.isNaN(time) ? "" : new Date(time).toISOString();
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
  from = "",
  to = "",
  nodeId = null,
} = {}) {
  const maximum = Math.min(200, Math.max(1, Number(limit) || 60));
  const start = Math.max(0, Number(offset) || 0);
  const keyword = String(q ?? "").trim().toLowerCase().slice(0, 120);
  const fromTime = timeBoundary(from);
  const toTime = timeBoundary(to);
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
  if (fromTime !== "") {
    filtered.push("created_at >= ?");
    params.push(fromTime);
  }
  if (toTime !== "") {
    filtered.push("created_at <= ?");
    params.push(toTime);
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
  const mediaIndex = key === "videos" ? result.images.length + position : position;
  return {
    file,
    mime: item.mime,
    bytes: item.bytes,
    createdAt: result.createdAt,
    index: mediaIndex,
  };
}

export async function getResultImage(id, index, nodeId = null) {
  return resultMedia(id, index, "images", nodeId);
}

export async function getResultVideo(id, index, nodeId = null) {
  return resultMedia(id, index, "videos", nodeId);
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
