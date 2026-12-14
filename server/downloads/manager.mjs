// 统一下载管理器：队列、并发、进度、暂停、继续、取消、重试与历史。
//
// 所有下载都经过这里：LoRA 站点文件、推理引擎发行包与 VigenFlow 权重准备。
// 文件传输细节在 transfer.mjs，进程任务与 HTTP 下载共用同一队列。
//
// 任务历史保存在 SQLite。带续传信息的下载任务在服务重启后恢复为暂停状态，
// 继续时从 .part 文件续传；不支持续传的任务标记为已中断。
// 令牌与请求头从不写入数据库。

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { db, transaction } from "../core/database.mjs";
import { validatorFor } from "../core/safetensors.mjs";
import { downloadFromMirrors } from "./transfer.mjs";

const MAX_NETWORK = Math.max(1, Number(process.env.DOWNLOAD_NETWORK_CONCURRENCY ?? 2));
const MAX_PROCESS = 1;
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const STALE_INTERRUPTION = "服务重启，任务已中断";
const RESUME_META = new Set(["queued", "running", "paused"]);

const tasks = new Map();
let activeNetwork = 0;
let activeProcess = 0;
let persistTimer = null;

function formatStatus(task) {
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
    percent: task.total > 0 ? Math.min(100, (task.received / task.total) * 100) : null,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.error,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    meta: task.meta,
    result: task.result,
    restored: task.restored === true,
    queuePosition: null,
    canPause:
      !task.restored &&
      (task.status === "running" || task.status === "queued") &&
      task.pausable === true &&
      !task.pauseRequested,
    canResume: task.status === "paused" && task.runner !== null,
    canCancel:
      (task.status === "queued" || task.status === "running" || task.status === "paused") &&
      task.cancellable === true,
    canRetry: (task.status === "failed" || task.status === "cancelled") && task.retryable === true && task.runner !== null,
    canRemove: TERMINAL.has(task.status),
  };
}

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

function schedulePersist() {
  if (persistTimer !== null) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist();
  }, 250);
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

function persist() {
  const payload = [...tasks.values()].map(serializable);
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

function retryRunner(task) {
  const retry = task.retry;
  if (retry === null || retry.kind !== "download" || typeof retry.url !== "string" || retry.url === "") {
    return null;
  }
  return async (ctx) => {
    ctx.setPausable(true);
    ctx.setCancellable(true);
    ctx.setRetryable(true);
    ctx.report({ phase: "下载模型", detail: task.detail === "" ? retry.url : task.detail });
    const validate = validatorFor(task.target);
    await downloadFromMirrors(ctx, {
      urls: Array.isArray(retry.urls) && retry.urls.length > 0 ? retry.urls : [retry.url],
      target: task.target,
      expectedSha256: typeof retry.sha256 === "string" && retry.sha256 !== "" ? retry.sha256 : null,
      expectedBytes: Number(retry.bytes) || 0,
      validate,
      reuseExisting: true,
    });
    return retry.result ?? null;
  };
}

function restore() {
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
    tasks.set(task.id, task);
  }
  if (tasks.size > 0) {
    schedulePersist();
  }
}
restore();

function createContext(task) {
  return {
    id: task.id,
    kind: task.kind,
    signal: task.controller.signal,
    store: task.store,
    get cancelled() {
      return task.cancelRequested;
    },
    get paused() {
      return task.pauseRequested;
    },
    update(update) {
      if (update.phase !== undefined) {
        task.phase = update.phase;
      }
      if (update.detail !== undefined) {
        task.detail = update.detail;
      }
      if (update.label !== undefined) {
        task.label = update.label;
      }
      if (update.source !== undefined) {
        task.source = update.source;
      }
      if (update.target !== undefined) {
        task.target = update.target;
      }
      if (update.meta !== undefined) {
        task.meta = { ...task.meta, ...update.meta };
      }
      if (update.total !== undefined) {
        task.total = Math.max(0, Number(update.total) || 0);
      }
      schedulePersist();
    },
    report(update) {
      if (update.phase !== undefined) {
        task.phase = update.phase;
      }
      if (update.detail !== undefined) {
        task.detail = update.detail;
      }
      if (update.meta !== undefined) {
        task.meta = { ...task.meta, ...update.meta };
      }
      if (update.total !== undefined) {
        task.total = Math.max(0, Number(update.total) || 0);
      }
      if (update.received !== undefined) {
        const now = Date.now();
        task.received = Math.max(0, Number(update.received) || 0);
        if (task.lastSampleAt === 0 || now - task.lastSampleAt >= 500) {
          const seconds = (now - task.lastSampleAt) / 1000;
          const delta = task.received - task.lastSampleBytes;
          if (task.lastSampleAt > 0 && seconds > 0 && delta >= 0) {
            const instantaneous = delta / seconds;
            task.speed = task.speed === 0 ? instantaneous : task.speed * 0.7 + instantaneous * 0.3;
          }
          task.lastSampleAt = now;
          task.lastSampleBytes = task.received;
        }
        task.etaSeconds =
          task.speed > 0 && task.total > task.received
            ? Math.max(0, Math.round((task.total - task.received) / task.speed))
            : null;
      }
      schedulePersist();
    },
    setPausable(value) {
      task.pausable = value === true;
    },
    setCancellable(value) {
      task.cancellable = value === true;
    },
    setRetryable(value) {
      task.retryable = value === true;
    },
    setCleanup(cleanup) {
      const previous = task.cleanup;
      task.cleanup = async () => {
        if (previous !== null) {
          await previous().catch(() => {});
        }
        await cleanup().catch(() => {});
      };
    },
  };
}

function settle(task, error, result) {
  if (task.cancelRequested) {
    task.status = "cancelled";
    task.phase = "已取消";
    task.error = null;
  } else if (task.pauseRequested) {
    task.status = "paused";
    task.phase = "已暂停";
    task.error = null;
  } else if (error !== undefined) {
    task.status = "failed";
    task.phase = "失败";
    task.error = error?.message ?? String(error);
  } else {
    task.status = "completed";
    task.phase = "完成";
    task.error = null;
    task.result = result ?? null;
    if (task.total === 0) {
      task.total = task.received;
    }
  }
  task.speed = 0;
  task.etaSeconds = null;
  task.pauseRequested = false;
  task.cancelRequested = false;
  task.controller = null;
  task.finishedAt = TERMINAL.has(task.status) ? Date.now() : null;
  schedulePersist();
}

function startTask(task) {
  task.status = "running";
  task.startedAt = Date.now();
  task.finishedAt = null;
  task.phase = task.phase === "排队中" ? "开始" : task.phase;
  task.error = null;
  task.pauseRequested = false;
  task.cancelRequested = false;
  task.speed = 0;
  task.etaSeconds = null;
  task.lastSampleAt = 0;
  task.lastSampleBytes = task.received;
  task.controller = new AbortController();
  const ctx = createContext(task);
  schedulePersist();
  (async () => {
    try {
      const result = await task.runner(ctx);
      settle(task, undefined, result);
    } catch (error) {
      settle(task, error);
    } finally {
      if (task.status === "cancelled" && task.cleanup !== null) {
        await task.cleanup().catch(() => {});
      }
      if (task.network) {
        activeNetwork -= 1;
      } else {
        activeProcess -= 1;
      }
      schedulePersist();
      pump();
    }
  })();
}

function pump() {
  for (const task of tasks.values()) {
    if (task.status !== "queued" || task.restored) {
      continue;
    }
    if (task.network) {
      if (activeNetwork >= MAX_NETWORK) {
        continue;
      }
      activeNetwork += 1;
    } else {
      if (activeProcess >= MAX_PROCESS) {
        continue;
      }
      activeProcess += 1;
    }
    startTask(task);
  }
}

function findBySubject(subject) {
  let found = null;
  for (const task of tasks.values()) {
    if (task.subject === subject) {
      found = task;
    }
  }
  return found;
}

export function listTasks(kind = null) {
  const values = [...tasks.values()].filter((task) => kind === null || task.kind === kind);
  values.sort((left, right) => {
    const rank = (task) =>
      task.status === "running" ? 0 : task.status === "queued" ? 1 : task.status === "paused" ? 2 : 3;
    const difference = rank(left) - rank(right);
    return difference !== 0 ? difference : right.createdAt - left.createdAt;
  });
  let queuePosition = 0;
  return values.map((task) => {
    const view = formatStatus(task);
    if (task.status === "queued") {
      queuePosition += 1;
      view.queuePosition = queuePosition;
    }
    return view;
  });
}

export function taskBySubject(subject) {
  const task = findBySubject(subject);
  return task === undefined || task === null ? null : formatStatus(task);
}

// 记录一个已经完成的任务，让不属于队列的导入也进入统一下载历史。
export function recordCompleted(spec) {
  const now = Date.now();
  const bytes = Math.max(0, Number(spec.bytes) || 0);
  const task = {
    id: randomUUID(),
    kind: String(spec.kind ?? "model"),
    subject: String(spec.subject ?? randomUUID()),
    label: String(spec.label ?? "导入完成"),
    source: String(spec.source ?? ""),
    target: String(spec.target ?? ""),
    detail: String(spec.detail ?? ""),
    phase: "完成",
    status: "completed",
    received: bytes,
    total: bytes,
    speed: 0,
    etaSeconds: null,
    error: null,
    createdAt: now,
    startedAt: now,
    finishedAt: now,
    meta: spec.meta ?? {},
    retry: null,
    result: spec.result ?? null,
    runner: null,
    network: false,
    pausable: false,
    cancellable: false,
    retryable: false,
    controller: null,
    pauseRequested: false,
    cancelRequested: false,
    restored: false,
    store: {},
    cleanup: null,
    lastSampleAt: 0,
    lastSampleBytes: bytes,
  };
  tasks.set(task.id, task);
  schedulePersist();
  return formatStatus(task);
}

export function enqueue(spec) {
  const subject = String(spec.subject ?? randomUUID());
  const existing = findBySubject(subject);
  if (existing !== null && RESUME_META.has(existing.status)) {
    throw new Error("相同下载任务正在进行");
  }
  if (spec.replaceFinishedSubject === true) {
    for (const [id, task] of tasks) {
      if (task.subject === subject && TERMINAL.has(task.status)) {
        tasks.delete(id);
      }
    }
  }
  const task = {
    id: randomUUID(),
    kind: String(spec.kind ?? "file"),
    subject,
    label: String(spec.label ?? "下载"),
    source: String(spec.source ?? ""),
    target: String(spec.target ?? ""),
    detail: String(spec.detail ?? ""),
    phase: String(spec.phase ?? "排队中"),
    status: "queued",
    received: 0,
    total: Math.max(0, Number(spec.total) || 0),
    speed: 0,
    etaSeconds: null,
    error: null,
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    meta: spec.meta ?? {},
    retry: spec.retry ?? null,
    result: null,
    runner: spec.runner,
    network: spec.network !== false,
    pausable: spec.pausable !== false,
    cancellable: spec.cancellable !== false,
    retryable: spec.retryable !== false,
    controller: null,
    pauseRequested: false,
    cancelRequested: false,
    restored: false,
    store: {},
    cleanup: null,
    lastSampleAt: 0,
    lastSampleBytes: 0,
  };
  tasks.set(task.id, task);
  schedulePersist();
  pump();
  return formatStatus(task);
}

function requireTask(id) {
  const task = tasks.get(String(id));
  if (task === undefined) {
    throw new Error("下载任务不存在");
  }
  return task;
}

export function pauseTask(id) {
  const task = requireTask(id);
  if (task.restored) {
    throw new Error("上次运行的任务已中断，不能继续");
  }
  if (task.status === "paused") {
    return formatStatus(task);
  }
  if (task.status === "queued") {
    task.status = "paused";
    task.phase = "已暂停";
    schedulePersist();
    return formatStatus(task);
  }
  if (task.status !== "running" || task.pausable !== true) {
    throw new Error("当前阶段不能暂停");
  }
  task.pauseRequested = true;
  task.phase = "正在暂停";
  task.controller?.abort();
  schedulePersist();
  return formatStatus(task);
}

export function resumeTask(id) {
  const task = requireTask(id);
  if (task.runner === null) {
    throw new Error("上次运行的任务已中断，无法继续");
  }
  if (task.status === "failed" && task.retryable !== true) {
    throw new Error("该任务不能重试");
  }
  if (task.status !== "paused" && task.status !== "failed") {
    throw new Error("任务当前不能继续");
  }
  task.status = "queued";
  task.phase = "排队中";
  task.error = null;
  task.finishedAt = null;
  task.restored = false;
  task.pauseRequested = false;
  task.cancelRequested = false;
  schedulePersist();
  pump();
  return formatStatus(task);
}

export async function cancelTask(id) {
  const task = requireTask(id);
  if (task.restored && task.runner === null) {
    return formatStatus(task);
  }
  if (TERMINAL.has(task.status)) {
    return formatStatus(task);
  }
  if (task.status === "queued" || task.status === "paused") {
    task.status = "cancelled";
    task.phase = "已取消";
    task.finishedAt = Date.now();
    task.pauseRequested = false;
    task.cancelRequested = false;
    if (task.cleanup !== null) {
      await task.cleanup().catch(() => {});
    }
    schedulePersist();
    return formatStatus(task);
  }
  task.cancelRequested = true;
  task.phase = "正在取消";
  task.controller?.abort();
  schedulePersist();
  return formatStatus(task);
}

export function retryTask(id) {
  const task = requireTask(id);
  if (task.restored || task.runner === null) {
    throw new Error("上次运行的任务已中断，请重新发起下载");
  }
  if (task.status !== "failed" && task.status !== "cancelled") {
    throw new Error("任务当前不能重试");
  }
  if (task.retryable !== true) {
    throw new Error("该任务不能重试");
  }
  task.status = "queued";
  task.phase = "排队中";
  task.error = null;
  task.finishedAt = null;
  task.pauseRequested = false;
  task.cancelRequested = false;
  schedulePersist();
  pump();
  return formatStatus(task);
}

export async function removeTask(id) {
  const task = requireTask(id);
  if (!TERMINAL.has(task.status)) {
    throw new Error("只能移除已结束的任务");
  }
  if (task.cleanup !== null) {
    await task.cleanup().catch(() => {});
  }
  tasks.delete(task.id);
  schedulePersist();
  return { id: task.id, removed: true };
}

export async function clearFinished() {
  let removed = 0;
  for (const [id, task] of tasks) {
    if (TERMINAL.has(task.status)) {
      if (task.cleanup !== null) {
        await task.cleanup().catch(() => {});
      }
      tasks.delete(id);
      removed += 1;
    }
  }
  if (removed > 0) {
    schedulePersist();
  }
  return { removed };
}

export function pauseAll() {
  for (const task of tasks.values()) {
    if (task.restored || task.pauseRequested) {
      continue;
    }
    if (task.status !== "queued" && task.status !== "running") {
      continue;
    }
    if (task.pausable !== true) {
      continue;
    }
    pauseTask(task.id);
  }
  return listTasks();
}

export function resumeAll() {
  for (const task of tasks.values()) {
    if (task.status !== "paused" || task.runner === null) {
      continue;
    }
    resumeTask(task.id);
  }
  return listTasks();
}

// 在系统文件管理器中定位下载目标；目标已删除时打开所在目录。
export function openTaskFolder(id) {
  const task = requireTask(id);
  if (task.target === "") {
    throw new Error("这个任务没有可打开的文件路径");
  }
  const target = path.resolve(task.target);
  let location;
  if (existsSync(target)) {
    location = target;
  } else {
    const parent = path.dirname(target);
    if (!existsSync(parent)) {
      throw new Error(`目录不存在：${parent}`);
    }
    location = parent;
  }
  const child = process.platform === "win32"
    ? spawn("explorer.exe", [existsSync(target) ? `/select,${target}` : location], { detached: true, stdio: "ignore" })
    : process.platform === "darwin"
      ? spawn("open", [location], { detached: true, stdio: "ignore" })
      : spawn("xdg-open", [location], { detached: true, stdio: "ignore" });
  child.on("error", (error) => {
    console.error(`打开下载目录失败：${error.message}`);
  });
  child.unref();
  return { id: task.id, opened: true, path: location };
}

export async function taskAction(id, action) {
  if (action === "open") {
    return openTaskFolder(id);
  }
  if (action === "pause") {
    return pauseTask(id);
  }
  if (action === "resume") {
    return resumeTask(id);
  }
  if (action === "cancel") {
    return cancelTask(id);
  }
  if (action === "retry") {
    return retryTask(id);
  }
  if (action === "remove") {
    return removeTask(id);
  }
  throw new Error(`未知的下载操作：${action}`);
}

