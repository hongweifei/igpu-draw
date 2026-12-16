// 统一下载管理器：队列、并发、进度、暂停、继续、取消、重试与历史。
//
// 所有下载都经过这里：LoRA 站点文件、推理引擎发行包与 VigenFlow 权重准备。
// 文件传输细节在 transfer.mjs，进程任务与 HTTP 下载共用同一队列。
//
// 任务历史保存在 SQLite；视图结构在 view.mjs，重启恢复与落盘在 history.mjs。
// 令牌与请求头从不写入数据库。

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { revealPath } from "../core/platform.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { RESUME_META, restoreTasks, writeHistory } from "./history.mjs";
import { TERMINAL, formatStatus } from "./view.mjs";

const MAX_PROCESS = 1;

const tasks = new Map();
let activeNetwork = 0;
let activeProcess = 0;
let persistTimer = null;

function schedulePersist() {
  if (persistTimer !== null) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeHistory(tasks.values());
  }, 250);
}

for (const task of restoreTasks()) {
  tasks.set(task.id, task);
}
if (tasks.size > 0) {
  schedulePersist();
}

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
  const maxNetwork = runtimeSettings().network.downloadConcurrency;
  for (const task of tasks.values()) {
    if (task.status !== "queued" || task.restored) {
      continue;
    }
    if (task.network) {
      if (activeNetwork >= maxNetwork) {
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
export async function openTaskFolder(id) {
  const task = requireTask(id);
  if (task.target === "") {
    throw new Error("这个任务没有可打开的文件路径");
  }
  const target = path.resolve(task.target);
  if (!existsSync(target) && !existsSync(path.dirname(target))) {
    throw new Error(`目录不存在：${path.dirname(target)}`);
  }
  const result = await revealPath(target);
  if (!result.opened) {
    throw new Error(`无法用 ${result.command} 打开 ${result.path}：${result.error ?? "系统文件管理器不可用"}；请手动打开该路径`);
  }
  return { id: task.id, opened: true, path: result.path };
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
