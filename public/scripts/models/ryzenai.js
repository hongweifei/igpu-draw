// Ryzen AI 官方权重卡片：与本地运行方式放在同一个模型分组里。
//
// 权重由 GenAI-SD 下载到工作台的 data/ryzenai-models；卡片只更新自己的状态，
// 下载期间不重建模型管理器的其他分区。

import { getJson, postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { submitDownloadRequest } from "../core/requests.js";
import { buildModelCard, renderModelCard } from "./card.js";
import { formatBytes } from "../core/format.js";
import { statusText, variantLabel } from "./shared.js";
import { modelState } from "./state.js";

let view = { items: [], installs: {} };
let installedSignature = "";
let refreshing = false;
let timer = null;
const cards = new Map();
const requestedRyzen = new Set();

function installedKey(data) {
  return data.items
    .filter((item) => item.installed)
    .map((item) => item.id)
    .sort()
    .join("|");
}

function installFor(item) {
  return view.installs?.[item.id] ?? null;
}

function statusOf(item) {
  const install = installFor(item);
  if (install?.running === true) {
    return { text: install.phase === "校验" ? "校验中" : "下载中", kind: "pending" };
  }
  if (item.installed) {
    return { text: "已安装", kind: "ready" };
  }
  if (item.partial) {
    return { text: "部分缓存", kind: "pending" };
  }
  return { text: "未安装", kind: "missing" };
}

function metaText(item) {
  const parts = [item.repo];
  if (item.installed) {
    parts.push(`${item.files} 个文件`, formatBytes(item.bytes));
  } else if (item.partial && item.files > 0) {
    parts.push(`${item.downloadedFiles} / ${item.files} 个文件`, formatBytes(item.bytes));
  } else if (item.partial) {
    parts.push(`${formatBytes(item.bytes)} 已缓存`);
  } else {
    parts.push(isAdmin() ? "等待下载" : "等待管理员下载");
  }
  return parts.join(" · ");
}

function anyInstallRunning() {
  return view.items.some((item) => installFor(item)?.running === true);
}

function clearTimer() {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function renderCard(card, item) {
  const job = installFor(item);
  const status = statusOf(item);
  const variant = variantLabel(item);
  const base = item.modelLabel ?? item.label;
  const flat = card.dataset.flat === "true";
  const supported = item.platformSupported !== false;
  const actions = [];
  if (supported && !isAdmin() && !item.installed) {
    if (requestedRyzen.has(item.id)) {
      actions.push({ label: "已提交申请", primary: true, disabled: true });
    } else {
      actions.push({
        label: item.partial ? "申请继续下载" : "申请下载",
        primary: true,
        onClick: (event) => requestInstall(item, event.currentTarget),
      });
    }
  }
  if (supported && isAdmin()) {
    if (job?.running === true) {
      actions.push({
        label: "取消",
        onClick: (event) => cancel(item, event.currentTarget),
      });
    } else {
      const busy = anyInstallRunning();
      if (item.installed) {
        actions.push({
          label: "校验",
          disabled: busy,
          title: busy ? "已有模型正在下载" : "",
          onClick: (event) => verify(item, event.currentTarget),
        });
      } else {
        actions.push({
          label: item.partial ? "继续下载" : "下载模型",
          primary: true,
          disabled: busy,
          title: busy ? "已有模型正在下载" : "",
          onClick: (event) => install(item, event.currentTarget),
        });
      }
      if (item.installed || item.partial) {
        actions.push({
          label: "打开目录",
          onClick: (event) => openDirectory(item, event.currentTarget),
        });
        actions.push({
          label: "删除",
          className: "ghost tiny danger-text",
          disabled: busy,
          title: busy ? "下载期间不能删除模型" : "",
          onClick: (event) => remove(item, event.currentTarget),
        });
      }
    }
  }

  renderModelCard(card, {
    flat,
    title: flat ? base : (variant !== "" ? variant : base),
    variant: flat && variant !== "" && variant !== base ? variant : "",
    badges: [{ text: item.channelLabel, kind: "channel" }],
    status: supported ? { text: status.text, kind: status.kind } : { text: "当前平台不可用", kind: "missing" },
    note: supported ? item.note : "Ryzen AI 官方运行时只提供 Windows 版本，当前平台不可用。",
    facts: [
      `${item.steps} 步`,
      `${item.width} × ${item.height}`,
      ...(item.referenceLimit > 0 ? [`参考图 ${item.referenceLimit} 张`] : []),
      ...(item.maxSize !== null && item.maxSize !== undefined ? [`最大 ${item.maxSize}`] : []),
    ],
    meta: metaText(item),
    path: item.directory,
    progress: job?.running === true ? `${job.phase} · ${job.percent}%` : "",
    error: job?.error ?? "",
    details: [],
    actions,
  });
}

function renderAll() {
  for (const [id, card] of cards) {
    const item = view.items.find((entry) => entry.id === id);
    if (item === undefined) {
      card.remove();
      cards.delete(id);
      continue;
    }
    renderCard(card, item);
  }
}

async function refresh() {
  if (refreshing) {
    return;
  }
  refreshing = true;
  clearTimer();
  try {
    const next = await getJson("/api/models/ryzenai");
    const changed = installedSignature !== "" && installedKey(next) !== installedSignature;
    view = next;
    installedSignature = installedKey(view);
    if (modelState.baseView !== null) {
      modelState.baseView.ryzenai = view;
    }
    renderAll();
    if (changed) {
      document.dispatchEvent(new CustomEvent("model-catalog-changed"));
    }
    if (view.items.some((item) => installFor(item)?.running === true)) {
      timer = setTimeout(() => {
        timer = null;
        refreshing = false;
        void refresh();
      }, 1200);
    } else {
      statusText("Ryzen AI 模型缓存已更新");
    }
  } catch (error) {
    statusText(`Ryzen AI 模型缓存读取失败：${error.message}`);
  } finally {
    if (timer === null) {
      refreshing = false;
    }
  }
}

async function requestInstall(item, button) {
  button.disabled = true;
  button.textContent = "提交中…";
  try {
    await submitDownloadRequest({
      kind: "model",
      action: "ryzenai",
      payload: { id: item.id, label: item.label },
    });
    requestedRyzen.add(item.id);
    button.textContent = "已提交申请";
    statusText(`下载申请已提交：${item.label}`);
    setStatus("Ryzen AI 模型下载申请已提交", item.label);
  } catch (error) {
    button.disabled = false;
    button.textContent = item.partial ? "申请继续下载" : "申请下载";
    statusText(error.message);
    setStatus("Ryzen AI 模型下载申请未提交", error.message);
  }
}

async function install(item, button) {
  button.disabled = true;
  statusText(`正在下载 ${item.label}…`);
  setStatus("正在下载 Ryzen AI 模型", item.repo);
  try {
    await postJson("/api/models/ryzenai/install", { id: item.id });
    await refresh();
  } catch (error) {
    button.disabled = false;
    statusText(`下载失败：${error.message}`);
    setStatus("Ryzen AI 模型下载失败", error.message);
  }
}

async function verify(item, button) {
  button.disabled = true;
  statusText(`正在校验 ${item.label}…`);
  setStatus("正在校验 Ryzen AI 模型", item.repo);
  try {
    await postJson("/api/models/ryzenai/install", { id: item.id, repair: true });
    await refresh();
  } catch (error) {
    button.disabled = false;
    statusText(`校验失败：${error.message}`);
    setStatus("Ryzen AI 模型校验失败", error.message);
  }
}

async function openDirectory(item, button) {
  button.disabled = true;
  try {
    await postJson("/api/models/ryzenai/open", { id: item.id });
    statusText("已打开模型目录", item.directory);
  } catch (error) {
    statusText(`无法打开目录：${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function cancel(item, button) {
  button.disabled = true;
  try {
    await postJson("/api/models/ryzenai/cancel", { id: item.id });
    await refresh();
  } catch (error) {
    button.disabled = false;
    statusText(`取消失败：${error.message}`);
  }
}

async function remove(item, button) {
  const confirmed = window.confirm(
    `删除 Ryzen AI 缓存？\n\n${item.label}\n${item.directory}\n\n下次下载会重新从 Hugging Face 获取权重。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  try {
    await postJson("/api/models/ryzenai/delete", { id: item.id });
    document.dispatchEvent(new CustomEvent("model-base-stale"));
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    button.disabled = false;
    statusText(`删除失败：${error.message}`);
  }
}

export function setRyzenModelView(data) {
  view = data ?? { items: [], installs: {} };
  installedSignature = installedKey(view);
}

export function stopRyzenAiPolling() {
  clearTimer();
  cards.clear();
}

export function buildRyzenModelCard(item, options = {}) {
  const card = buildModelCard({
    flat: options.flat === true,
    title: item.modelLabel ?? item.label,
    badges: [],
    status: null,
    note: "",
    facts: [],
    details: [],
    actions: [],
  });
  card.dataset.ryzenId = item.id;
  card.dataset.flat = String(options.flat === true);
  cards.set(item.id, card);
  renderCard(card, item);
  if (installFor(item)?.running === true) {
    void refresh();
  }
  return card;
}
