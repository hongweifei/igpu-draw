// 下载历史持久化：任务状态批量写入 SQLite，服务重启时恢复可继续的任务。
//
// 带续传信息的下载任务恢复为暂停状态，继续时从 .part 文件续传；不支持续传
// 的任务标记为已中断。令牌与请求头从不写入数据库。

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { db, transaction } from "../core/database.mjs";
import { retryRunner } from "./retry.mjs";

export const STALE_INTERRUPTION = "服务重启，任务已中断";
export const RESUME_META = new Set(["queued", "running", "paused"]);

function serializable(task) {
  return {
    id: task.id,
    kind: task.kind,
    subject: task.subject,
    label: task.label,
    source: task.source,
    target: task.target,
    detail: task.detail,
    phase: task.phase,
    status: task.status,
    received: task.received,
    total: task.total,
    error: task.error,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    meta: task.meta,
    retry: task.retry,
    result: task.result,
  };
}

function parseJson(text, fallback) {
  if (typeof text !== "string") {
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function writeHistory(values) {
  const payload = [...values].map(serializable);
  try {
    const insert = db().prepare(`
      INSERT INTO downloads (
        id, kind, subject, label, source, target, detail, phase, status,
        received, total, error, created_at, started_at, finished_at,
        meta, retry, result, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    transaction((database) => {
      database.prepare("DELETE FROM downloads").run();
      const now = Date.now();
      for (const task of payload) {
        insert.run(
          task.id, task.kind, task.subject, task.label, task.source, task.target,
          task.detail, task.phase, task.status, task.received, task.total, task.error,
          task.createdAt, task.startedAt, task.finishedAt,
          JSON.stringify(task.meta ?? {}),
          task.retry === null ? null : JSON.stringify(task.retry),
          task.result === null ? null : JSON.stringify(task.result),
          now,
        );
      }
    });
  } catch (error) {
    console.error(`下载任务状态写入失败：${error.message}`);
  }
}

export function restoreTasks() {
  const restored = [];
  const rows = db().prepare("SELECT * FROM downloads ORDER BY created_at DESC LIMIT 200").all().reverse();
  for (const item of rows) {
    const interrupted = RESUME_META.has(item.status);
    const stale = item.status === "failed" && item.error === STALE_INTERRUPTION;
    const resumable = item.status === "failed"
      && typeof item.target === "string"
      && item.target !== ""
      && (existsSync(`${item.target}.part`) || existsSync(`${item.target}.partial`));
    const recoverable = interrupted || stale || resumable;
    const task = {
      id: item.id,
      kind: String(item.kind ?? "file"),
      subject: String(item.subject ?? item.id),
      label: String(item.label ?? "下载"),
      source: String(item.source ?? ""),
      target: String(item.target ?? ""),
      detail: String(item.detail ?? ""),
      phase: interrupted ? "已中断" : String(item.phase ?? ""),
      status: interrupted ? "failed" : String(item.status ?? "failed"),
      received: Number(item.received ?? 0),
      total: Number(item.total ?? 0),
      speed: 0,
      etaSeconds: null,
      error: interrupted ? STALE_INTERRUPTION : (item.error ?? null),
      createdAt: Number(item.created_at ?? Date.now()),
      startedAt: item.started_at ?? null,
      finishedAt: interrupted ? Date.now() : (item.finished_at ?? null),
      meta: parseJson(item.meta, {}),
      retry: parseJson(item.retry, null),
      result: parseJson(item.result, null),
      runner: null,
      network: item.kind !== "prepare",
      pausable: false,
      cancellable: false,
      retryable: false,
      controller: null,
      pauseRequested: false,
      cancelRequested: false,
      restored: true,
      store: {},
      cleanup: null,
      lastSampleAt: 0,
      lastSampleBytes: 0,
    };
    const meta = task.meta ?? {};
    if ((task.kind === "lora" || task.kind === "file" || task.kind === "model") && task.target !== "") {
      task.cleanup = async () => {
        await rm(`${task.target}.part`, { force: true });
      };
    } else if (task.kind === "engine" && typeof meta.archive === "string") {
      task.cleanup = async () => {
        await rm(meta.archive, { force: true });
        if (typeof meta.staging === "string" && meta.staging !== "") {
          await rm(meta.staging, { recursive: true, force: true });
        }
      };
    }
    if (recoverable && task.retry === null && task.target !== "" && /^https?:\/\//i.test(task.source)) {
      task.retry = {
        kind: "download",
        url: task.source,
        result: {
          root: typeof meta.root === "string" ? meta.root : "",
          path: typeof meta.path === "string" ? meta.path : "",
          model: typeof meta.model === "string" ? meta.model : "",
          file: typeof meta.file === "string" ? meta.file : "",
        },
      };
    }
    let runner = recoverable
      ? retryRunner(task)
      : null;
    if (
      runner === null
      && task.kind === "prepare"
      && typeof meta.model === "string"
      && meta.model !== ""
      && (interrupted || item.status === "failed")
    ) {
      runner = async (ctx) => {
        const { prepareRunner } = await import("../engines/weights.mjs");
        return prepareRunner(meta.model, meta.force === true)(ctx);
      };
    }
    if (runner !== null && task.target !== "") {
      task.runner = runner;
      task.status = "paused";
      task.phase = "服务重启，任务已暂停";
      task.detail = task.kind === "prepare" ? "已保留已下载的部分，可以继续" : "已保留下载进度，可以继续";
      task.error = null;
      task.finishedAt = null;
      task.pausable = task.kind !== "prepare";
      task.cancellable = true;
      task.retryable = true;
    }
    restored.push(task);
  }
  return restored;
}
