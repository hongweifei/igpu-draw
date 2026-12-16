// 下载任务视图：把内部任务状态转换为接口返回结构。

export const TERMINAL = new Set(["completed", "failed", "cancelled"]);

export function formatStatus(task) {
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
