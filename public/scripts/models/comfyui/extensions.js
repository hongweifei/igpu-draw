// ComfyUI 加速扩展区块：列出可安装节点、云端引擎与 SageAttention 状态。
//
// 仅管理员可以启动安装；轮询只更新固定节点，只有安装进行中才请求状态，
// 避免整张卡片重建和页面闪烁。VisionPlaid 与 SageAttention 不创建安装按钮。

import { getJson, postJson } from "../../core/api.js";
import { isAdmin } from "../../core/session.js";
import { create, makeButton } from "../../core/ui.js";

const POLL_INTERVAL_MS = 1500;

function lastLine(value) {
  const text = typeof value === "string" ? value : "";
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines.at(-1) ?? "";
}

function badgeFor(entry) {
  if (entry.kind === "attention") {
    return entry.installed
      ? ["已就绪", "ready"]
      : ["不支持", "missing"];
  }
  if (entry.installed) {
    return ["已安装", "ready"];
  }
  if (entry.supported !== true || entry.blocked === true) {
    return ["不支持", "missing"];
  }
  if (entry.installable === true) {
    return ["可安装", "pending"];
  }
  return ["不支持", "missing"];
}

function prerequisiteText(entry) {
  const parts = [];
  const prerequisite = entry.prerequisite;
  if (entry.blocked === true && prerequisite && prerequisite.available !== true) {
    parts.push(`缺少系统依赖：${prerequisite.label}`);
    if (typeof prerequisite.manual === "string" && prerequisite.manual !== "") {
      parts.push(prerequisite.manual);
    }
  } else if (typeof entry.manualInstruction === "string" && entry.manualInstruction !== "") {
    parts.push(entry.manualInstruction);
  }
  return parts.join(" ");
}

function createCard(entry, handlers) {
  const card = create("article", "comfy-extension");
  card.dataset.extensionId = entry.id;
  const head = create("div", "comfy-extension-head");
  const label = create("strong", "", "");
  const badge = create("span", "resource-badge", "");
  head.append(label, badge);
  const description = create("p", "hint comfy-extension-description", "");
  const note = create("p", "hint comfy-extension-note", "");
  const prerequisite = create("p", "hint danger-text comfy-extension-prerequisite", "");
  const status = create("p", "hint comfy-extension-status", "");
  const progress = create("pre", "comfy-extension-progress", "");
  const error = create("p", "hint danger-text comfy-extension-error", "");
  const actions = create("div", "comfy-extension-actions");
  progress.hidden = true;
  error.hidden = true;
  prerequisite.hidden = true;
  actions.hidden = true;
  const nodes = {
    card,
    label,
    badge,
    description,
    note,
    prerequisite,
    status,
    progress,
    error,
    actions,
    installButton: null,
  };
  if (entry.kind === "plugin" && entry.installable === true) {
    const button = makeButton("", "primary tiny", () => {
      void handlers.install(entry.id);
    });
    button.hidden = true;
    actions.append(button);
    nodes.installButton = button;
  }
  card.append(head, description, note, prerequisite, status, progress, error, actions);
  return nodes;
}

function renderEntry(entry, nodes, anyRunning) {
  nodes.label.textContent = entry.label ?? entry.id;
  const [badgeText, badgeClass] = badgeFor(entry);
  nodes.badge.textContent = badgeText;
  nodes.badge.className = `resource-badge ${badgeClass}`;
  nodes.description.textContent = entry.description ?? "";
  nodes.description.hidden = nodes.description.textContent === "";
  nodes.note.textContent = entry.note ?? "";
  nodes.note.hidden = nodes.note.textContent === "";
  const prerequisite = prerequisiteText(entry);
  nodes.prerequisite.textContent = prerequisite;
  nodes.prerequisite.hidden = prerequisite === "";
  nodes.status.textContent = entry.status ?? "";
  const install = entry.install ?? {};
  if (install.running === true) {
    nodes.progress.textContent = [install.phase, lastLine(install.detail)].filter(Boolean).join("\n");
    nodes.progress.hidden = false;
    nodes.error.hidden = true;
    nodes.actions.hidden = true;
    if (nodes.installButton !== null) {
      nodes.installButton.disabled = true;
    }
    return;
  }
  nodes.progress.hidden = true;
  if (install.error) {
    nodes.error.textContent = `安装失败：${install.error}`;
    nodes.error.hidden = false;
  } else {
    nodes.error.hidden = true;
  }
  if (nodes.installButton === null) {
    nodes.actions.hidden = true;
    return;
  }
  const allowed = isAdmin()
    && entry.installable === true
    && entry.supported === true
    && entry.blocked !== true
    && entry.installed !== true
    && !anyRunning;
  nodes.installButton.hidden = !allowed;
  nodes.installButton.disabled = !allowed;
  nodes.installButton.textContent = install.error ? "重试安装" : `安装 ${entry.label}`;
  nodes.actions.hidden = !allowed;
}

export function buildComfyuiExtensions() {
  const box = create("section", "comfy-extensions");
  const head = create("div", "comfy-extensions-head");
  const summary = create("span", "hint comfy-extensions-summary", "正在检查 ComfyUI 加速扩展…");
  head.append(create("strong", "", "加速扩展"), summary);
  const list = create("div", "comfy-extensions-list");
  box.append(head, list);

  const cards = new Map();
  let lastStatus = null;
  let timer = null;
  let loading = false;
  let busy = false;

  function anyRunning() {
    return lastStatus?.entries?.some((entry) => entry.install?.running === true) === true;
  }

  function schedule() {
    if (timer !== null || !box.isConnected) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (!box.isConnected) {
        return;
      }
      void load();
    }, POLL_INTERVAL_MS);
  }

  function render(status) {
    if (status === null || !Array.isArray(status.entries)) {
      summary.textContent = "加速扩展状态格式不正确。";
      summary.classList.add("danger-text");
      return;
    }
    lastStatus = status;
    summary.className = "hint comfy-extensions-summary";
    const entries = status.entries;
    const running = entries.some((entry) => entry.install?.running === true);
    const pluginInstalled = entries.filter((entry) => entry.kind !== "attention" && entry.installed === true).length;
    const attentionReady = entries.some((entry) => entry.kind === "attention" && entry.installed === true);
    const backend = status.backend === "unknown" && typeof status.reason === "string" && status.reason !== ""
      ? status.reason
      : status.backendLabel || "未检测到 CUDA 或 ROCm 后端";
    summary.textContent = [
      `后端：${backend}`,
      `平台：${status.platformLabel || status.platform || "未知平台"}`,
      pluginInstalled > 0 ? `已安装 ${pluginInstalled} 个扩展` : "",
      attentionReady ? "SageAttention CK 已就绪" : "",
      status.comfyuiRunning === true ? "ComfyUI 运行中" : "ComfyUI 未运行",
    ].filter((value) => value !== "").join(" · ");
    for (const entry of entries) {
      let nodes = cards.get(entry.id);
      if (nodes === undefined) {
        nodes = createCard(entry, { install });
        cards.set(entry.id, nodes);
        list.append(nodes.card);
      }
      renderEntry(entry, nodes, running);
    }
  }

  async function install(id) {
    if (busy) {
      return;
    }
    busy = true;
    const nodes = cards.get(id);
    if (nodes?.installButton) {
      nodes.installButton.disabled = true;
    }
    try {
      const status = await postJson("/api/models/comfyui/extensions/install", { id });
      render(status);
      if (anyRunning()) {
        schedule();
      }
    } catch (failure) {
      if (nodes !== undefined) {
        nodes.error.textContent = `安装启动失败：${failure.message}`;
        nodes.error.hidden = false;
        if (nodes.installButton !== null) {
          nodes.installButton.disabled = false;
        }
      }
    } finally {
      busy = false;
    }
  }

  async function load() {
    if (loading) {
      return;
    }
    loading = true;
    try {
      const status = await getJson("/api/models/comfyui/extensions");
      render(status);
      if (anyRunning()) {
        schedule();
      }
    } catch (failure) {
      const message = failure.message.includes("未知接口")
        ? "当前服务进程尚未加载 ComfyUI 加速扩展接口，请重启 iGPU Draw 服务后刷新页面"
        : failure.message;
      summary.textContent = `无法检查加速扩展：${message}`;
      summary.classList.add("danger-text");
      if (anyRunning()) {
        schedule();
      }
    } finally {
      loading = false;
    }
  }

  queueMicrotask(() => {
    void load();
  });
  return box;
}
