// 模型站点下载：状态渲染、提交申请、接入模型与任务轮询。
import { getJson, postJson } from "../../core/api.js";
import { el } from "../../core/dom.js";
import { submitDownloadRequest } from "../../core/requests.js";
import { isAdmin } from "../../core/session.js";
import { attachModelFile } from "../../models/attach.js";
import { token } from "./prefs.js";
import { selectedFile, selectedVersion, setStatusText } from "./selection.js";
import { cards, opened } from "./state.js";

let polling = false;
let pollTimer = null;

export function renderDownload(entry) {
  const { button, attach, state, progress, fill } = entry.refs;
  const download = entry.download;
  const file = selectedFile(entry);
  const installed = file?.installed === true;
  progress.hidden = true;
  button.disabled = false;
  attach.hidden = true;
  attach.disabled = false;
  state.className = "site-download-state";
  if (download?.request === true) {
    button.textContent = "已提交申请";
    button.disabled = true;
    state.textContent = "等待管理员审批";
    return;
  }
  if (download === undefined) {
    button.textContent = isAdmin() ? "下载到本地" : "申请下载";
    state.textContent = isAdmin()
      ? (installed
        ? "模型目录中已有同名文件；下载会使用版本后缀，不覆盖原文件"
        : "选择模型目录和类别后下载")
      : "选择模型目录和类别后提交申请";
    return;
  }
  if (download.running) {
    button.textContent = "下载中";
    button.disabled = true;
    const total = Number(download.total) || 0;
    const received = Number(download.received) || 0;
    const percent = total > 0 ? Math.min(100, (received / total) * 100) : 0;
    progress.hidden = false;
    fill.style.width = `${percent.toFixed(1)}%`;
    state.textContent = `${download.phase}${total > 0 ? ` · ${percent.toFixed(1)}%` : ""}`;
    return;
  }
  if (download.done) {
    button.textContent = "已下载";
    button.disabled = true;
    state.classList.add("done");
    state.textContent = download.file === null ? "下载完成" : `已保存：${download.file}`;
    attach.hidden = download.file === null || entry.attached === true;
    return;
  }
  if (download.paused) {
    button.textContent = "继续下载";
    state.textContent = "已暂停，继续由下载管理器执行";
    return;
  }
  if (download.error !== null) {
    button.textContent = "重试下载";
    state.classList.add("error");
    state.textContent = download.error;
    return;
  }
  button.textContent = "下载到本地";
  state.textContent = download.phase;
}

export async function attachDownload(entry, button) {
  const downloadState = entry.download;
  if (downloadState?.done !== true || downloadState.file === null) {
    return;
  }
  button.disabled = true;
  const fileName = downloadState.file.split("/").filter(Boolean).pop() ?? downloadState.file;
  const fallback = fileName.replace(/\.[^.]+$/, "");
  const label = downloadState.modelName ? downloadState.modelName : fallback;
  try {
    const result = await attachModelFile({
      root: downloadState.root ?? entry.root,
      path: downloadState.file,
      label,
      family: label,
    });
    if (result.opened !== true) {
      entry.attached = true;
      button.hidden = true;
    }
  } catch (error) {
    setStatusText(`接入失败：${error.message}`);
  } finally {
    button.disabled = false;
  }
}

export async function download(entry) {
  if (entry.download?.paused === true && typeof entry.download.taskId === "string") {
    try {
      await postJson(`/api/downloads/${entry.download.taskId}/resume`, {});
      entry.download = { ...entry.download, paused: false, running: true, status: "queued", phase: "排队中" };
      renderDownload(entry);
      startPolling();
    } catch (error) {
      setStatusText(`继续下载失败：${error.message}`);
    }
    return;
  }
  const version = selectedVersion(entry);
  const file = selectedFile(entry);
  if (file === null) {
    setStatusText("该版本没有可下载文件");
    return;
  }
  const button = entry.refs.button;
  button.disabled = true;
  if (!isAdmin()) {
    try {
      await submitDownloadRequest({
        kind: "model",
        action: "model-site",
        payload: {
          versionId: version.id,
          fileName: file.name,
          root: entry.refs.root.value,
          category: entry.refs.category.value,
          allowMirror: false,
          modelName: entry.model.name,
          baseModel: version.baseModel,
        },
      });
      entry.download = { request: true, running: false, done: false, error: null, phase: "等待管理员审批" };
      entry.root = entry.refs.root.value;
      entry.category = entry.refs.category.value;
      renderDownload(entry);
      setStatusText(`下载申请已提交：${file.name}`);
    } catch (error) {
      button.disabled = false;
      setStatusText(error.message);
    }
    return;
  }
  try {
    const task = await postJson("/api/models/site/download", {
      versionId: version.id,
      fileName: file.name,
      root: entry.refs.root.value,
      category: entry.refs.category.value,
      token: token(),
      allowMirror: el.modelSiteMirror.checked,
      modelName: entry.model.name,
      baseModel: version.baseModel,
    });
    entry.download = task;
    entry.root = entry.refs.root.value;
    entry.category = entry.refs.category.value;
    renderDownload(entry);
    startPolling();
    setStatusText(`已加入下载管理器：${file.name}`);
  } catch (error) {
    button.disabled = false;
    setStatusText(`下载失败：${error.message}`);
  }
}

function applyDownloads(tasks) {
  const byKey = new Map(tasks.map((task) => [task.siteKey, task]));
  for (const entry of cards) {
    if (entry.download === undefined) {
      continue;
    }
    const updated = byKey.get(entry.download.siteKey);
    if (updated !== undefined) {
      if (entry.download.done !== true && updated.done === true) {
        document.dispatchEvent(new CustomEvent("model-files-changed"));
      }
      entry.download = updated;
      renderDownload(entry);
    }
  }
}

async function poll() {
  if (!isAdmin()) {
    return;
  }
  if (polling) {
    schedulePoll();
    return;
  }
  polling = true;
  try {
    const payload = await getJson("/api/models/site/downloads");
    applyDownloads(Array.isArray(payload) ? payload : []);
  } catch (error) {
    setStatusText(`下载状态读取失败：${error.message}`);
  } finally {
    polling = false;
    schedulePoll();
  }
}

function activeDownloads() {
  return cards.some((entry) => entry.download?.running === true);
}

function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (!opened || !activeDownloads()) {
    return;
  }
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 1000);
}

export function startPolling() {
  if (!isAdmin() || !opened) {
    return;
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 400);
}

export function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}
