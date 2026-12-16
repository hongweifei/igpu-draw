// 下载任务卡片：把单个任务渲染成进度、速度、来源与可执行操作。

import { postJson } from "../core/api.js";
import { copyText } from "../core/clipboard.js";
import { setStatus } from "../core/dom.js";
import { formatBytes } from "../core/format.js";
import { create } from "../core/ui.js";
import { attachModelFile } from "../models/attach.js";

const KIND_LABELS = {
  lora: "LoRA",
  model: "模型",
  engine: "引擎安装",
  prepare: "权重准备",
  file: "文件",
};

const STATUS_LABELS = {
  queued: "排队中",
  running: "进行中",
  paused: "已暂停",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const attachedTasks = new Set();

export function kindLabel(kind) {
  return KIND_LABELS[kind] ?? kind;
}

export function isActive(task) {
  return task.status === "queued" || task.status === "running" || task.status === "paused";
}

function formatSpeed(value) {
  const bytes = Number(value) || 0;
  if (bytes <= 0) {
    return "";
  }
  return `${formatBytes(bytes)}/s`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds === null || seconds <= 0) {
    return "";
  }
  const total = Math.round(seconds);
  if (total < 60) {
    return `${total} 秒`;
  }
  if (total < 3600) {
    return `${Math.floor(total / 60)} 分 ${total % 60} 秒`;
  }
  return `${Math.floor(total / 3600)} 小时 ${Math.floor((total % 3600) / 60)} 分`;
}

function sourceLabel(value) {
  if (typeof value !== "string" || value === "") {
    return "";
  }
  try {
    const url = new URL(value);
    return url.hostname;
  } catch {
    return value;
  }
}

function conversionDetail(detail) {
  if (typeof detail !== "string" || detail === "") {
    return null;
  }
  const clean = detail.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
  const percent = /(\d{1,3})%/.exec(clean);
  const counts = /\b(\d+)\/(\d+)\b/.exec(clean);
  if (percent === null || counts === null) {
    return null;
  }
  const value = Number(counts[1]);
  const max = Number(counts[2]);
  return {
    detail: /Fetching/i.test(clean) ? `已获取 ${value} / ${max} 个文件` : `转换进度 ${value} / ${max}`,
    progress: { value, max, percent: Number(percent[1]) },
  };
}

function attachTarget(task) {
  if (task.kind !== "model" || task.status !== "completed") {
    return null;
  }
  const root = task.meta?.root ?? task.result?.root ?? "";
  const file = task.meta?.path ?? task.result?.path ?? task.result?.file ?? "";
  if (typeof root !== "string" || root === "" || typeof file !== "string" || file === "") {
    return null;
  }
  if (root === "openvino") {
    return null;
  }
  return { root, file };
}

function actionButton(label, action, className, poll) {
  const button = create("button", className, label);
  button.type = "button";
  button.addEventListener("click", () => {
    button.disabled = true;
    const taskId = encodeURIComponent(button.dataset.task);
    postJson(`/api/downloads/${taskId}/${action}`, {})
      .then(() => poll())
      .catch((error) => {
        button.disabled = false;
        setStatus("下载操作失败", error.message);
      });
  });
  return button;
}

export function buildTask(task, { poll }) {
  const item = create("article", "download-item");
  const head = create("div", "download-head");
  head.append(create("span", `download-kind kind-${task.kind}`, kindLabel(task.kind)));
  const label = create("strong", "download-label", task.label);
  label.title = task.label;
  head.append(label);
  const status = create("span", `download-state status-${task.status}`, STATUS_LABELS[task.status] ?? task.status);
  head.append(status);
  item.append(head);

  const parsedDetail = String(task.label ?? "").includes("OpenVINO 转换")
    ? conversionDetail(task.detail)
    : null;
  const detail = create("p", "download-detail");
  const parts = [task.phase];
  if (parsedDetail !== null) {
    parts.push(parsedDetail.detail);
  } else if (task.detail !== "") {
    parts.push(task.detail);
  }
  if (task.restored) {
    parts.push(task.status === "paused" ? "上次运行已暂停" : "上次运行已中断");
  }
  if (task.queuePosition !== null) {
    parts.push(`队列第 ${task.queuePosition} 位`);
  }
  detail.textContent = parts.join(" · ");
  item.append(detail);

  const total = Number(task.total) || 0;
  const received = Number(task.received) || 0;
  const conversion = task.meta?.conversionProgress ?? parsedDetail?.progress ?? null;
  const conversionPercent = conversion === null ? null : Number(conversion.percent);
  const percent = total > 0
    ? Math.min(100, (received / total) * 100)
    : (Number.isFinite(conversionPercent) ? Math.max(0, Math.min(100, conversionPercent)) : null);
  const track = create("div", "download-track");
  const fill = create("span", "download-fill");
  fill.style.width = percent === null
    ? (task.status === "completed" ? "100%" : task.status === "running" ? "35%" : "0%")
    : `${percent}%`;
  if (percent === null && task.status === "running") {
    fill.classList.add("indeterminate");
  }
  track.append(fill);
  item.append(track);

  const metrics = create("p", "download-metrics");
  const bits = [];
  if (total > 0) {
    bits.push(`${formatBytes(received)} / ${formatBytes(total)}`);
  } else if (conversion !== null) {
    bits.push(`${conversion.value} / ${conversion.max} 个文件`);
  }
  if (percent !== null) {
    bits.push(`${percent.toFixed(0)}%`);
  }
  if (task.status === "running" && total > 0) {
    const speed = formatSpeed(task.speed);
    const eta = formatEta(task.etaSeconds);
    if (speed !== "") {
      bits.push(speed);
    }
    if (eta !== "") {
      bits.push(`剩余 ${eta}`);
    }
  }
  const source = sourceLabel(task.source);
  if (source !== "") {
    bits.push(source);
  }
  if (task.target !== "") {
    bits.push(task.target);
  }
  metrics.textContent = bits.join(" · ");
  metrics.title = bits.join(" · ");
  item.append(metrics);

  if (task.error) {
    const error = create("p", "download-error", task.error);
    item.append(error);
  }

  const actions = create("div", "download-actions");
  if (task.canPause) {
    const button = actionButton("暂停", "pause", "ghost tiny", poll);
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canResume) {
    const button = actionButton("继续", "resume", "ghost tiny", poll);
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canCancel) {
    const button = actionButton("取消", "cancel", "ghost tiny", poll);
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canRetry) {
    const button = actionButton("重试", "retry", "ghost tiny", poll);
    button.dataset.task = task.id;
    actions.append(button);
  }
  const target = attachTarget(task);
  if (target !== null && !attachedTasks.has(task.id)) {
    const attach = create("button", "ghost tiny", "在 iGPU Draw 中使用");
    attach.type = "button";
    attach.title = "文件已下载；接入后才能在 iGPU Draw 创作画布中运行";
    attach.addEventListener("click", async () => {
      attach.disabled = true;
      const name = (target.file.split("/").filter(Boolean).pop() ?? target.file).replace(/\.[^.]+$/, "");
      const label = typeof task.meta?.modelName === "string" && task.meta.modelName !== ""
        ? task.meta.modelName
        : name;
      try {
        const result = await attachModelFile({ root: target.root, path: target.file, label, family: label });
        if (result.opened === true) {
          attach.disabled = false;
        } else {
          attachedTasks.add(task.id);
          attach.textContent = "已接入";
        }
      } catch (error) {
        attach.disabled = false;
        setStatus("模型接入失败", error.message);
      }
    });
    actions.append(attach);
  }
  if (task.target !== "") {
    const open = actionButton("打开目录", "open", "ghost tiny", poll);
    open.dataset.task = task.id;
    actions.append(open);
    const copy = create("button", "ghost tiny", "复制路径");
    copy.type = "button";
    copy.addEventListener("click", () => {
      void copyText(task.target).then(() => {
        copy.textContent = "已复制";
        setTimeout(() => {
          copy.textContent = "复制路径";
        }, 1200);
      }).catch((error) => {
        setStatus("复制路径失败", error.message);
      });
    });
    actions.append(copy);
  }
  if (task.canRemove) {
    const button = actionButton("移除", "remove", "ghost tiny", poll);
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (actions.children.length > 0) {
    item.append(actions);
  }
  return item;
}
