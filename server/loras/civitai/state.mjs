// Civitai LoRA 下载状态：把统一下载管理器的任务转换为站点状态视图。

import { existsSync } from "node:fs";
import path from "node:path";
import { listTasks } from "../../downloads/manager.mjs";
import { LORA_DIR } from "../../core/paths.mjs";

export function siteState(task) {
  const meta = task.meta ?? {};
  const active = task.status === "queued" || task.status === "running";
  return {
    id: meta.siteKey ?? task.id,
    taskId: task.id,
    versionId: meta.versionId ?? null,
    fileName: meta.fileName ?? "",
    phase: task.phase,
    status: task.status,
    running: active,
    paused: task.status === "paused",
    cancelled: task.status === "cancelled",
    received: task.received,
    total: task.total,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.status === "failed" ? task.error : null,
    done: task.status === "completed",
    file: meta.file ?? task.result?.file ?? null,
    registered: meta.registered ?? task.result?.registered ?? false,
    warning: meta.warning ?? task.result?.warning ?? null,
  };
}

export function downloadStates() {
  return listTasks("lora")
    .filter((task) => task.restored !== true)
    .filter((task) => typeof task.meta?.siteKey === "string")
    .filter(
      (task) =>
        task.status !== "completed" ||
        typeof task.meta?.file !== "string" ||
        existsSync(path.join(LORA_DIR, task.meta.file)),
    )
    .map(siteState);
}


