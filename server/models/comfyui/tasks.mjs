// ComfyUI 模型下载任务视图：把统一下载管理器的任务映射为模型库条目状态。

import { listTasks } from "../../downloads/index.mjs";
import { huggingFaceEndpoints } from "../sources.mjs";

export function taskMap() {
  const tasks = new Map();
  for (const task of listTasks("model")) {
    if (!tasks.has(task.subject)) {
      tasks.set(task.subject, task);
    }
  }
  return tasks;
}

export function taskView(task) {
  if (task === undefined || task === null) {
    return null;
  }
  return {
    id: task.id,
    status: task.status,
    phase: task.phase,
    detail: task.detail,
    received: task.received,
    total: task.total,
    percent: task.percent,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.error,
    canPause: task.canPause,
    canResume: task.canResume,
    canCancel: task.canCancel,
    canRetry: task.canRetry,
  };
}

export function activeTask(tasks, relative) {
  const task = tasks.get(`model:comfyui:${relative}`);
  return task !== undefined && ["queued", "running", "paused"].includes(task.status) ? task : null;
}

// 下载候选地址：HuggingFace 追加镜像端点，GitHub 追加加速前缀。
export function downloadUrls(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return [];
  }
  const urls = [parsed.toString()];
  if (parsed.hostname === "huggingface.co" || parsed.hostname === "hf-mirror.com") {
    const suffix = `${parsed.pathname}${parsed.search}`;
    for (const endpoint of huggingFaceEndpoints()) {
      try {
        const candidate = new URL(`${endpoint}${suffix}`);
        if (candidate.protocol === "https:") {
          urls.push(candidate.toString());
        }
      } catch {
        // 配置的端点不合法时保留其他候选地址。
      }
    }
  }
  if (parsed.hostname === "github.com" || parsed.hostname === "raw.githubusercontent.com") {
    urls.push(`https://ghfast.top/${parsed.toString()}`);
  }
  return [...new Set(urls)];
}
