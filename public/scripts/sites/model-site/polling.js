// 模型站点的下载提交、附件接入与任务轮询。
import { getJson, postJson } from "../../core/api.js";
import { el } from "../../core/dom.js";
import { submitDownloadRequest } from "../../core/requests.js";
import { isAdmin } from "../../core/session.js";
import { attachModelFile } from "../../models/attach.js";
import { renderDownload, selectedFile, selectedVersion, setStatusText } from "./cards.js";
import { token } from "./prefs.js";
import { cards, opened } from "./state.js";

let polling = false;
let pollTimer = null;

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

