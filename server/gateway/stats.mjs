// 网关路由统计：按账号记录每条自动路由的请求量、成功失败、耗时、令牌用量与媒体数量。
//
// 统计只服务于设置页展示，不参与路由判断；路由标识变化时保留旧记录，
// 当前模型列表只合并同标识的统计。

import { db } from "../core/database.mjs";
import { scopeKey } from "../core/scopes.mjs";
import { cleanText } from "../core/util.mjs";

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

function usageCounts(usage) {
  if (usage === null || usage === undefined || typeof usage !== "object") {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }
  const promptTokens = number(
    usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? usage.prompt_token_count,
  );
  const completionTokens = number(
    usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? usage.candidates_token_count,
  );
  const reportedTotal = number(
    usage.total_tokens ?? usage.totalTokenCount ?? usage.total_token_count,
  );
  return {
    promptTokens,
    completionTokens,
    totalTokens: reportedTotal > 0 ? reportedTotal : promptTokens + completionTokens,
  };
}

export function recordGatewayRoute(scope, routeId, { ok, ms, error = null, usage = null, media = 0, nodeId = "" }) {
  const duration = Number.isFinite(Number(ms)) ? Math.max(0, Math.round(Number(ms))) : 0;
  const counts = usageCounts(usage);
  const mediaCount = Math.max(0, Math.round(Number(media) || 0));
  const now = Date.now();
  db().prepare(`
    INSERT INTO gateway_route_stats
      (scope_id, route_id, node_id, requests, successes, failures, total_ms, last_ms,
       prompt_tokens, completion_tokens, total_tokens, media_count, last_ok, last_error, last_used_at)
    VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(scope_id, route_id) DO UPDATE SET
      node_id = excluded.node_id,
      requests = requests + 1,
      successes = successes + excluded.successes,
      failures = failures + excluded.failures,
      total_ms = total_ms + excluded.total_ms,
      last_ms = excluded.last_ms,
      prompt_tokens = prompt_tokens + excluded.prompt_tokens,
      completion_tokens = completion_tokens + excluded.completion_tokens,
      total_tokens = total_tokens + excluded.total_tokens,
      media_count = media_count + excluded.media_count,
      last_ok = excluded.last_ok,
      last_error = excluded.last_error,
      last_used_at = excluded.last_used_at
  `).run(
    scopeKey(scope),
    String(routeId),
    String(nodeId ?? ""),
    ok ? 1 : 0,
    ok ? 0 : 1,
    duration,
    duration,
    counts.promptTokens,
    counts.completionTokens,
    counts.totalTokens,
    mediaCount,
    ok ? 1 : 0,
    ok ? null : cleanText(error, 500),
    now,
  );
}

export function gatewayRouteStats(scope) {
  const rows = db().prepare(`
    SELECT route_id, node_id, requests, successes, failures, total_ms, last_ms,
      prompt_tokens, completion_tokens, total_tokens, media_count,
      last_ok, last_error, last_used_at
    FROM gateway_route_stats WHERE scope_id = ?
  `).all(scopeKey(scope));
  return Object.fromEntries(rows.map((row) => [row.route_id, {
    requests: row.requests,
    successes: row.successes,
    failures: row.failures,
    nodeId: row.node_id,
    totalMs: row.total_ms,
    avgMs: row.requests > 0 ? Math.round(row.total_ms / row.requests) : 0,
    lastMs: row.last_ms,
    promptTokens: row.prompt_tokens,
    completionTokens: row.completion_tokens,
    totalTokens: row.total_tokens,
    mediaCount: row.media_count,
    lastOk: row.last_ok === 1,
    lastError: row.last_error,
    lastUsedAt: row.last_used_at,
  }]));
}

// 节点维度用量：同一账号下按节点汇总，在线模型归入空节点标识。
export function gatewayNodeStats(scope) {
  const rows = db().prepare(`
    SELECT node_id,
      SUM(requests) AS requests,
      SUM(successes) AS successes,
      SUM(failures) AS failures,
      SUM(total_ms) AS total_ms,
      SUM(total_tokens) AS total_tokens,
      SUM(media_count) AS media_count,
      MAX(last_used_at) AS last_used_at
    FROM gateway_route_stats WHERE scope_id = ?
    GROUP BY node_id
  `).all(scopeKey(scope));
  return rows.map((row) => ({
    nodeId: row.node_id,
    requests: row.requests,
    successes: row.successes,
    failures: row.failures,
    totalMs: row.total_ms,
    avgMs: row.requests > 0 ? Math.round(row.total_ms / row.requests) : 0,
    totalTokens: row.total_tokens,
    mediaCount: row.media_count,
    lastUsedAt: row.last_used_at,
  }));
}
