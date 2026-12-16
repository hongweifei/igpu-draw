// ComfyUI 目录条目的下载申请、安装、删除与任务操作。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { submitDownloadRequest } from "../../core/requests.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { makeButton } from "../../core/ui.js";
import { openEnginePanel } from "../../engines/index.js";
import { formatBytes } from "../../core/format.js";
import { statusText } from "../shared.js";

const TASK_LABELS = {

  queued: "排队中",
  running: "下载中",
  paused: "已暂停",
  completed: "已完成",
  failed: "下载失败",
  cancelled: "已取消",
};

const TASK_ACTIVE = new Set(["queued", "running", "paused"]);
export const requested = new Set();

function refreshModels() {
  document.dispatchEvent(new CustomEvent("model-base-stale"));
}

export function taskLabel(task) {
  if (task === null || task === undefined) {
    return "";
  }
  const label = TASK_LABELS[task.status] ?? task.status;
  if (TASK_ACTIVE.has(task.status) && Number.isFinite(task.percent)) {
    return `${label} ${Math.round(task.percent)}%`;
  }
  return label;
}

export function taskSummary(task) {
  const parts = [taskLabel(task)];
  if (Number(task.speed) > 0) {
    parts.push(`${formatBytes(task.speed)}/秒`);
  }
  if (Number.isFinite(task.etaSeconds) && task.etaSeconds > 0) {
    parts.push(`剩余 ${Math.ceil(task.etaSeconds)} 秒`);
  }
  return parts.filter((value) => value !== "").join(" · ");
}

export function taskKind(task) {
  if (task === null || task === undefined) {
    return "";
  }
  if (task.status === "failed" || task.status === "cancelled") {
    return "missing";
  }
  if (task.status === "completed") {
    return "ready";
  }
  return "pending";
}

export function activeTask(entry) {
  return entry.task !== null && entry.task !== undefined && TASK_ACTIVE.has(entry.task.status);
}

export function openDownloads() {
  document.dispatchEvent(new CustomEvent("open-downloads"));
}

export function openComfyDirectory() {
  return postJson("/api/models/open", { root: "comfyui" }).then((result) => {
    statusText(`已在文件管理器中打开：${result.directory ?? "ComfyUI 模型目录"}`);
  });
}

export function setComfyPath() {
  document.dispatchEvent(new CustomEvent("model-manager-close"));
  void openEnginePanel();
}

function showRequestError(error) {
  statusText(`下载申请失败：${error.message}`);
  setStatus("下载申请失败", error.message);
  showToast("下载申请失败", { detail: error.message, kind: "error" });
}

export async function requestCatalog(button, entry) {
  button.disabled = true;
  try {
    await submitDownloadRequest({
      kind: "model",
      action: "comfyui",
      payload: { id: entry.id },
    });
    requested.add(`model:${entry.id}`);
    button.textContent = "已提交申请";
    statusText(`下载申请已提交：${entry.name}`);
    setStatus("ComfyUI 模型下载申请已提交", entry.name);
  } catch (error) {
    if (error.message.includes("已经有人提交") || error.message.includes("已经提交过")) {
      requested.add(`model:${entry.id}`);
      button.textContent = "已提交申请";
      statusText(error.message);
      return;
    }
    button.disabled = false;
    showRequestError(error);
  }
}

export async function installCatalog(button, entry) {
  button.disabled = true;
  button.textContent = "正在加入…";
  try {
    const result = await postJson("/api/models/comfyui/install", { id: entry.id });
    const tasks = Array.isArray(result.tasks) ? result.tasks : [];
    statusText(
      tasks.length > 1
        ? `已加入 ${tasks.length} 个下载任务：${entry.name}`
        : `已加入下载管理器：${entry.name}`,
    );
    setStatus("ComfyUI 模型已加入下载管理器", entry.name);
    refreshModels();
  } catch (error) {
    button.disabled = false;
    button.textContent = "下载";
    statusText(`下载启动失败：${error.message}`);
    setStatus("ComfyUI 模型下载启动失败", error.message);
    showToast("ComfyUI 模型下载启动失败", { detail: error.message, kind: "error" });
  }
}

export async function deleteEntry(button, entry) {
  const confirmed = window.confirm(
    `删除 ComfyUI 模型文件？\n\n${entry.name}\n${entry.relative}\n\n只删除 ComfyUI 模型目录中的文件，下载管理器历史不会删除。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  try {
    await postJson("/api/models/delete", { root: "comfyui", path: entry.relative });
    statusText(`已删除：${entry.name}`);
    setStatus("ComfyUI 模型已删除", entry.name);
    refreshModels();
  } catch (error) {
    button.disabled = false;
    statusText(`删除失败：${error.message}`);
    setStatus("ComfyUI 模型删除失败", error.message);
  }
}

async function taskAction(button, task, action) {
  button.disabled = true;
  try {
    await postJson(`/api/downloads/${encodeURIComponent(task.id)}/${action}`, {});
    statusText(action === "pause" ? "下载已暂停" : "下载已继续");
    refreshModels();
  } catch (error) {
    button.disabled = false;
    statusText(`下载操作失败：${error.message}`);
  }
}

export function taskActions(task) {
  if (!isAdmin() || task === null || task === undefined) {
    return [];
  }
  const actions = [];
  if (task.canPause === true) {
    actions.push(makeButton("暂停", "ghost tiny", (event) => {
      void taskAction(event.currentTarget, task, "pause");
    }));
  }
  if (task.canResume === true) {
    actions.push(makeButton("继续", "ghost tiny", (event) => {
      void taskAction(event.currentTarget, task, "resume");
    }));
  }
  return actions;
}
