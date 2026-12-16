// 统一下载管理器界面：列表、筛选、进度、速度、预计时间与操作。
//
// 轮询 /api/downloads，关闭弹窗后仍然更新顶栏计数与状态栏通知。
// 模型安装与导入、LoRA、引擎安装与 VigenFlow 权重准备都在同一列表中，操作统一走
// /api/downloads/<id>/<pause|resume|cancel|retry|remove>。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { refreshLoras } from "../generation/catalog/sync.js";
import { openModelManager } from "../models/manager.js";
import { registerSettingsSection, showSettings } from "../settings/index.js";
import { create } from "../core/ui.js";
import { buildTask, isActive, kindLabel } from "./task.js";

let tasks = [];
let filter = "active";
let pollTimer = null;
let polling = false;
let opened = false;
let firstPoll = true;
const knownStatus = new Map();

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
    el.downloadList.append(buildTask(task, { poll }));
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

function openDownloads() {
  opened = true;
  showSettings("downloads");
  render();
  void poll();
}

export function startDownloads() {
  el.downloadToggle.addEventListener("click", openDownloads);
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
  document.addEventListener("settings-section-changed", (event) => {
    opened = event.detail === "downloads";
  });
  registerSettingsSection("downloads", () => {
    opened = true;
    render();
    void poll();
  });
  void poll();
}
