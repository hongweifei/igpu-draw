// 统一下载管理器界面：列表、筛选、进度、速度、预计时间与操作。
//
// 轮询 /api/downloads，关闭弹窗后仍然更新顶栏计数与状态栏通知。
// 模型安装与导入、LoRA、引擎安装与 VigenFlow 权重准备都在同一列表中，操作统一走
// /api/downloads/<id>/<pause|resume|cancel|retry|remove>。

import { getJson, postJson } from "../core/api.js";
import { formatBytes } from "../core/format.js";
import { refreshLoras } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { attachModelFile } from "../models/attach.js";
import { openModelManager } from "../models/manager.js";
import { create } from "../core/ui.js";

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

let tasks = [];
let filter = "active";
let pollTimer = null;
let polling = false;
let opened = false;
let firstPoll = true;
const knownStatus = new Map();
const attachedTasks = new Set();

function kindLabel(kind) {
  return KIND_LABELS[kind] ?? kind;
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

function isActive(task) {
  return task.status === "queued" || task.status === "running" || task.status === "paused";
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

function updateBadge() {
  const active = tasks.filter(isActive).length;
  el.downloadBadge.textContent = String(active);
  el.downloadBadge.hidden = active === 0;
  el.downloadToggle.classList.toggle("busy", active > 0);
  el.downloadToggle.title =
    active === 0 ? "下载管理器" : `下载管理器 · ${active} 个任务进行中`;
}

function updateStatus() {
  const active = tasks.filter(isActive).length;
  const finished = tasks.length - active;
  if (tasks.length === 0) {
    el.downloadStatus.textContent = "暂无下载任务";
  } else {
    el.downloadStatus.textContent = `${active} 个进行中 · ${finished} 个已结束`;
  }
  el.downloadPauseAll.disabled = !tasks.some((task) => task.canPause);
  el.downloadResumeAll.disabled = !tasks.some((task) => task.canResume);
}

function notifyTransitions() {
  for (const task of tasks) {
    const previous = knownStatus.get(task.id);
    if (firstPoll || previous === undefined) {
      continue;
    }
    const wasActive = previous === "queued" || previous === "running" || previous === "paused";
    if (!wasActive) {
      continue;
    }
    if (task.status === "completed") {
      setStatus(`${kindLabel(task.kind)}完成`, task.label);
      if (task.kind === "lora") {
        void refreshLoras().catch(() => {});
        document.dispatchEvent(new CustomEvent("loras-changed"));
      }
      if (task.kind === "model") {
        document.dispatchEvent(new CustomEvent("model-files-changed"));
        document.dispatchEvent(new CustomEvent("model-catalog-changed"));
      } else if (task.kind === "engine" || task.kind === "prepare") {
        document.dispatchEvent(new CustomEvent("model-catalog-changed"));
      }
    } else if (task.status === "failed") {
      setStatus(`${kindLabel(task.kind)}失败`, task.error ?? task.label);
      if (task.kind === "lora") {
        document.dispatchEvent(new CustomEvent("loras-changed"));
      }
    } else if (task.status === "cancelled" && task.kind === "lora") {
      document.dispatchEvent(new CustomEvent("loras-changed"));
    }
  }
  knownStatus.clear();
  for (const task of tasks) {
    knownStatus.set(task.id, task.status);
  }
  firstPoll = false;
}

function actionButton(label, action, className = "ghost tiny") {
  const button = create("button", className, label);
  button.type = "button";
  button.addEventListener("click", () => {
    button.disabled = true;
    postJson(`/api/downloads/${encodeURIComponent(button.dataset.task)}/${action}`, {})
      .then(() => poll())
      .catch((error) => {
        button.disabled = false;
        setStatus("下载操作失败", error.message);
      });
  });
  return button;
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

function buildTask(task) {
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
    parts.push("上次运行已中断");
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
    const button = actionButton("暂停", "pause");
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canResume) {
    const button = actionButton("继续", "resume", "ghost tiny");
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canCancel) {
    const button = actionButton("取消", "cancel");
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (task.canRetry) {
    const button = actionButton("重试", "retry", "ghost tiny");
    button.dataset.task = task.id;
    actions.append(button);
  }
  const target = attachTarget(task);
  if (target !== null && !attachedTasks.has(task.id)) {
    const attach = create("button", "ghost tiny", "接入模型");
    attach.type = "button";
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
    const open = actionButton("打开目录", "open");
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
    const button = actionButton("移除", "remove");
    button.dataset.task = task.id;
    actions.append(button);
  }
  if (actions.children.length > 0) {
    item.append(actions);
  }
  return item;
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function filteredTasks() {
  if (filter === "active") {
    return tasks.filter(isActive);
  }
  if (filter === "finished") {
    return tasks.filter((task) => !isActive(task));
  }
  return tasks;
}

function render() {
  updateBadge();
  updateStatus();
  if (!opened) {
    return;
  }
  const scrollTop = el.downloadList.scrollTop;
  el.downloadList.innerHTML = "";
  const visible = filteredTasks();
  if (visible.length === 0) {
    const empty = create(
      "p",
      "download-empty",
      filter === "active" ? "当前没有进行中的下载。" : "还没有下载记录。",
    );
    el.downloadList.append(empty);
    return;
  }
  for (const task of visible) {
    el.downloadList.append(buildTask(task));
  }
  el.downloadList.scrollTop = scrollTop;
}

async function poll() {
  if (polling) {
    schedule();
    return;
  }
  polling = true;
  try {
    const payload = await getJson("/api/downloads");
    tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
    notifyTransitions();
    render();
  } catch (error) {
    el.downloadStatus.textContent = `下载任务读取失败：${error.message}`;
  } finally {
    polling = false;
    schedule();
  }
}

function schedule() {
  clearTimeout(pollTimer);
  const active = tasks.some(isActive);
  const delay = active || opened ? 1000 : 5000;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, delay);
}

function setFilter(value) {
  filter = value;
  for (const button of el.downloadFilters.querySelectorAll(".download-filter")) {
    button.classList.toggle("active", button.dataset.filter === value);
    button.setAttribute("aria-selected", String(button.dataset.filter === value));
  }
  render();
}

export function openDownloads() {
  opened = true;
  el.downloadOverlay.hidden = false;
  render();
  void poll();
}

export function closeDownloads() {
  if (el.downloadOverlay.hidden) {
    return;
  }
  opened = false;
  el.downloadOverlay.hidden = true;
  el.downloadToggle.focus();
}

export function startDownloads() {
  el.downloadToggle.addEventListener("click", openDownloads);
  el.downloadClose.addEventListener("click", closeDownloads);
  el.downloadOverlay.addEventListener("click", (event) => {
    if (event.target === el.downloadOverlay) {
      closeDownloads();
    }
  });
  el.downloadFilters.addEventListener("click", (event) => {
    const button = event.target.closest(".download-filter");
    if (button !== null) {
      setFilter(button.dataset.filter);
    }
  });
  const bulk = (route, label) => {
    postJson(route, {})
      .then(() => {
        setStatus(`${label}已提交`, "");
        return poll();
      })
      .catch((error) => setStatus(`${label}失败`, error.message));
  };
  el.downloadPauseAll.addEventListener("click", () => {
    bulk("/api/downloads/pause-all", "全部暂停");
  });
  el.downloadResumeAll.addEventListener("click", () => {
    bulk("/api/downloads/resume-all", "全部继续");
  });
  el.downloadAddModel.addEventListener("click", () => {
    closeDownloads();
    openModelManager("base", "download");
  });
  el.downloadClear.addEventListener("click", () => {
    postJson("/api/downloads/clear", {})
      .then(() => poll())
      .catch((error) => setStatus("清除下载记录失败", error.message));
  });
  el.downloadRefresh.addEventListener("click", () => {
    void poll();
  });
  document.addEventListener("open-downloads", openDownloads);
  void poll();
}