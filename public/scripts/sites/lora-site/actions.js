// LoRA 站点下载、轮询、清单刷新与弹窗开关。
import { getJson, postJson } from "../../core/api.js";
import { delay } from "../../core/async.js";
import { el, setStatus } from "../../core/dom.js";
import { revealTab } from "../../core/layout.js";
import { submitDownloadRequest } from "../../core/requests.js";
import { isAdmin } from "../../core/session.js";
import { state } from "../../core/store.js";
import { refreshLoras } from "../../generation/catalog.js";
import { fileKey, locateLora } from "../../loras/index.js";
import {
  applyPreview,
  compatible,
  downloadKey,
  installedState,
  renderDownload,
  stateFor,
} from "./entry.js";
import { abortSearch, cancelSearch, searchNow, searching } from "./paging.js";
import { restorePreferences, restoreToken, saveToken } from "./prefs.js";
import { cards, downloads } from "./state.js";

let pollTimer = null;

let pollBusy = false;
let stateEpoch = 0;
let refreshChain = Promise.resolve();
function scheduleRefresh(entry) {
  const file = entry.state?.file;
  if (!file) {
    return;
  }
  refreshChain = refreshChain
    .then(() => refreshAndVerify(entry, file))
    .catch((error) => setStatus("LoRA 清单刷新失败", error.message));
}

async function refreshAndVerify(entry, file) {
  const attempts = state.loraChannel === "comfyui" ? 4 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const items = await refreshLoras();
    if (items.some((item) => fileKey(item.file) === fileKey(file))) {
      return true;
    }
    if (attempt + 1 < attempts) {
      await delay(650);
    }
  }
  if (state.loraChannel === "comfyui") {
    setStatus("LoRA 已下载", "ComfyUI 清单未刷新，请刷新引擎或重启 ComfyUI");
  } else if (entry.state?.warning) {
    setStatus("LoRA 已下载", entry.state.warning);
  } else if (state.loraChannel === "npu") {
    setStatus("LoRA 已下载", "当前 VigenFlow 清单未包含该文件");
  }
  return false;
}

export async function viewDownload(entry) {
  const file = entry.state?.file;
  if (!file) {
    return;
  }
  closeLoraSite();
  revealTab("loras");
  setStatus("正在定位 LoRA", file);
  await refreshLoras();
  if (await locateLora(file)) {
    setStatus("已定位 LoRA", file);
  } else {
    setStatus("LoRA 已下载", "当前通道清单中没有这个文件，请刷新引擎后重试");
  }
}

export async function poll() {
  if (!isAdmin()) {
    return;
  }
  if (pollBusy) {
    schedulePoll();
    return;
  }
  pollBusy = true;
  const epoch = stateEpoch;
  try {
    const states = await getJson("/api/loras/site/downloads");
    if (epoch !== stateEpoch) {
      schedulePoll();
      return;
    }
    downloads.clear();
    for (const downloadState of states) {
      downloads.set(String(downloadState.id), downloadState);
    }
    let active = false;
    for (const entry of cards) {
      const key = downloadKey(entry);
      const serverState = downloads.get(key);
      const visibleState = serverState ?? installedState(entry);
      renderDownload(entry, visibleState);
      if (serverState?.running === true) {
        active = true;
      }
      if (serverState?.error && !entry.errorNotified) {
        entry.errorNotified = true;
        const message = `下载失败：${serverState.error}`;
        el.loraSiteStatus.textContent = message;
        if (el.loraSiteOverlay.hidden) {
          setStatus("LoRA 下载失败", serverState.error);
        }
      }
      if (serverState?.done === true && !entry.notified) {
        entry.notified = true;
        el.loraSiteStatus.textContent = `${entry.model.name} 下载完成`;
        if (el.loraSiteOverlay.hidden) {
          setStatus("LoRA 下载完成", serverState.file ?? entry.model.name);
        }
        scheduleRefresh(entry);
      }
    }
    if (active) {
      schedulePoll();
    }
  } catch (error) {
    el.loraSiteStatus.textContent = `读取下载进度失败：${error.message}`;
  } finally {
    pollBusy = false;
  }
}

function schedulePoll() {
  if (pollTimer !== null) {
    return;
  }
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 700);
}
export async function download(entry) {
  if (
    entry.version.downloadable !== true ||
    (entry.file === null && (entry.version.files ?? []).length > 0) ||
    (state.loraChannel === "npu" && entry.version.vigenflowManaged === true)
  ) {
    return;
  }
  entry.notified = false;
  entry.errorNotified = false;
  entry.authHinted = false;
  const versionCompatible = compatible(entry.version);
  const npu = state.loraChannel === "npu" && versionCompatible && state.loraModel !== "";
  if (!isAdmin()) {
    entry.button.disabled = true;
    entry.registerButton.disabled = true;
    entry.button.textContent = "正在提交";
    entry.status.classList.remove("error", "done");
    entry.status.textContent = "正在提交下载申请…";
    try {
      await submitDownloadRequest({
        kind: "lora",
        action: "lora-site",
        payload: {
          versionId: Number(entry.version.id),
          fileName: entry.file?.name ?? "",
          allowMirror: false,
          channel: npu ? "npu" : "",
          model: npu ? state.loraModel : "",
        },
      });
      const requested = {
        id: `request:${downloadKey(entry)}`,
        request: true,
        running: false,
        done: false,
        error: null,
        phase: "等待管理员审批",
      };
      downloads.set(downloadKey(entry), requested);
      renderDownload(entry, requested);
      el.loraSiteStatus.textContent = `${entry.model.name} 下载申请已提交`;
    } catch (error) {
      renderDownload(entry, stateFor(entry));
      el.loraSiteStatus.textContent = error.message;
    }
    return;
  }
  saveToken();
  entry.button.disabled = true;
  entry.registerButton.disabled = true;
  entry.button.textContent = "正在开始";
  entry.status.classList.remove("error", "done");
  entry.status.textContent = "正在通知服务端…";
  try {
    const downloadState = await postJson("/api/loras/site/download", {
      versionId: Number(entry.version.id),
      fileName: entry.file?.name ?? "",
      token: el.loraSiteToken.value.trim(),
      allowMirror: el.loraSiteMirror.checked,
      channel: npu ? "npu" : "",
      model: npu ? state.loraModel : "",
    });
    downloads.set(String(downloadState.id), downloadState);
    stateEpoch += 1;
    renderDownload(entry, downloadState);
    el.loraSiteStatus.textContent = `${entry.model.name} 开始下载`;
    schedulePoll();
  } catch (error) {
    renderDownload(entry, { error: error.message, running: false, done: false });
    el.loraSiteStatus.textContent = `下载失败：${error.message}`;
  }
}
export function openLoraSite() {
  el.loraSiteOverlay.hidden = false;
  restoreToken();
  restorePreferences();
  if (state.loraChannel === "npu") {
    el.loraSiteChannelHint.hidden = false;
    el.loraSiteChannelHint.textContent =
      "当前通道 VigenFlow：权重齐全的清单版本直接复用；清单条目缺权重时可以下载补齐；新的兼容版本注册到清单；不兼容版本只保存到本地 loras/civitai。";
  } else {
    el.loraSiteChannelHint.hidden = true;
  }
  for (const entry of cards) {
    applyPreview(entry);
  }
  el.loraSiteQuery.focus();
  if (cards.length === 0 && !searching) {
    searchNow();
    return;
  }
  void poll();
}

export function closeLoraSite() {
  if (el.loraSiteOverlay.hidden) {
    return;
  }
  cancelSearch();
  abortSearch();

  el.loraSiteOverlay.hidden = true;
  el.loraSiteOpen.focus();
  void poll();
}
