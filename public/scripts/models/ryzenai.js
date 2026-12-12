// Ryzen AI 官方权重卡片：与本地运行方式放在同一个模型分组里。
//
// 权重由 GenAI-SD 下载到工作台的 config/ryzenai-models；卡片只更新自己的状态，
// 下载期间不重建模型管理器的其他分区。

import { getJson, postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { create, makeButton } from "../core/ui.js";
import { badge, formatBytes, statusText, variantLabel } from "./shared.js";
import { modelState } from "./state.js";

let view = { items: [], installs: {} };
let installedSignature = "";
let refreshing = false;
let timer = null;
const cards = new Map();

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
    parts.push("等待下载");
  }
  return parts.join(" · ");
}

function specText(item) {
  const parts = [`${item.steps} 步`, `${item.width} × ${item.height}`];
  if (item.referenceLimit > 0) {
    parts.push(`参考图 ${item.referenceLimit} 张`);
  }
  if (item.maxSize !== null && item.maxSize !== undefined) {
    parts.push(`最大 ${item.maxSize}`);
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
  card.innerHTML = "";
  const head = create("div", "resource-preset-head");
  const title = card.dataset.flat === "true"
    ? (item.modelLabel ?? item.label)
    : variantLabel(item);
  head.append(create("strong", "", title));
  head.append(badge(item.channelLabel, "channel"));
  const status = statusOf(item);
  head.append(badge(status.text, status.kind));
  card.append(head);

  if (item.note !== undefined && item.note !== "") {
    card.append(create("p", "hint", item.note));
  }
  card.append(create("span", "resource-meta", specText(item)));
  card.append(create("span", "resource-meta", metaText(item)));
  const location = create("code", "resource-path", item.directory);
  location.title = item.directory;
  card.append(location);

  const job = installFor(item);
  if (job?.running === true) {
    const progress = create(
      "span",
      "resource-meta",
      `${job.phase} · ${job.percent}% · ${formatBytes(item.bytes ?? 0)}`,
    );
    card.append(progress);
  } else if (job?.error !== null && job?.error !== undefined) {
    const error = create("span", "resource-meta", job.error);
    error.title = job.error;
    card.append(error);
  }

  const actions = create("div", "resource-preset-actions");
  if (job?.running === true) {
    actions.append(makeButton("取消", "ghost tiny", (event) => cancel(item, event.currentTarget)));
  } else {
    const busy = anyInstallRunning();
    if (item.installed) {
      const verifyButton = makeButton("校验", "ghost tiny", (event) => verify(item, event.currentTarget));
      verifyButton.disabled = busy;
      verifyButton.title = busy ? "已有模型正在下载" : "";
      actions.append(verifyButton);
    } else {
      const download = makeButton(
        item.partial ? "继续下载" : "下载",
        "ghost tiny accent",
        (event) => install(item, event.currentTarget),
      );
      download.disabled = busy;
      download.title = busy ? "已有模型正在下载" : "";
      actions.append(download);
    }
    if (item.installed || item.partial) {
      actions.append(makeButton("打开目录", "ghost tiny", (event) => openDirectory(item, event.currentTarget)));
      const removeButton = makeButton("删除", "ghost tiny danger-text", (event) => remove(item, event.currentTarget));
      removeButton.disabled = busy;
      removeButton.title = busy ? "下载期间不能删除模型" : "";
      actions.append(removeButton);
    }
  }
  actions.classList.add("inline");
  head.append(actions);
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
  const card = create("article", "resource-preset ryzen-preset");
  card.dataset.ryzenId = item.id;
  card.dataset.flat = String(options.flat === true);
  cards.set(item.id, card);
  renderCard(card, item);
  if (installFor(item)?.running === true) {
    void refresh();
  }
  return card;
}
