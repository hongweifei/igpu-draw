// ComfyUI 加速扩展区块：扩展安装、SageAttention 开关与模型加速动作。
//
// 卡片只创建一次，轮询只更新固定节点；安装、注意力切换或 TensorRT 构建
// 进行中才请求状态，避免整张卡片重建和页面闪烁。

import { getJson, postJson } from "../../core/api.js";
import { create } from "../../core/ui.js";
import { createExtensionCard, renderExtension } from "./extensions-view.js";

const POLL_INTERVAL_MS = 1500;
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
    return lastStatus?.entries?.some((entry) =>
      entry.install?.running === true || entry.model?.task?.running === true) === true;
  }

  async function reloadModelCatalog() {
    try {
      const { reloadAfterCustomChange } = await import("../custom/data.js");
      await reloadAfterCustomChange();
    } catch {
      // 模型目录刷新失败不影响当前扩展卡片状态。
    }
  }

  function refresh(extensionId) {
    if (lastStatus === null) {
      return;
    }
    const entry = lastStatus.entries.find((item) => item.id === extensionId);
    const nodes = cards.get(extensionId);
    if (entry === undefined || nodes === undefined) {
      return;
    }
    renderExtension(entry, nodes, { running: anyRunning(), busy });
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
    const finishedTasks = lastStatus === null
      ? []
      : status.entries.filter((entry) => {
        const previous = lastStatus.entries.find((item) => item.id === entry.id);
        return previous?.model?.task?.running === true
          && entry.model?.task?.running !== true
          && !entry.model?.task?.error;
      });
    lastStatus = status;
    if (finishedTasks.length > 0) {
      void reloadModelCatalog();
    }
    summary.className = "hint comfy-extensions-summary";
    const entries = status.entries;
    const running = entries.some((entry) =>
      entry.install?.running === true || entry.model?.task?.running === true);
    const pluginInstalled = entries.filter((entry) => entry.kind !== "attention" && entry.installed === true).length;
    const attentionEntry = entries.find((entry) => entry.kind === "attention");
    const attentionText = attentionEntry === undefined
      ? ""
      : attentionEntry.attention?.enabled === true
        ? "SageAttention 已启用"
        : attentionEntry.supported === true
          ? "SageAttention 可启用"
          : "";
    const backend = status.backend === "unknown" && typeof status.reason === "string" && status.reason !== ""
      ? status.reason
      : status.backendLabel || "未检测到 CUDA 或 ROCm 后端";
    summary.textContent = [
      `后端：${backend}`,
      `平台：${status.platformLabel || status.platform || "未知平台"}`,
      pluginInstalled > 0 ? `已安装 ${pluginInstalled} 个扩展` : "",
      attentionText,
      status.comfyuiRunning === true ? "ComfyUI 运行中" : "ComfyUI 未运行",
    ].filter((value) => value !== "").join(" · ");
    for (const entry of entries) {
      let nodes = cards.get(entry.id);
      if (nodes === undefined) {
        nodes = createExtensionCard(entry, { install, attention, model, refresh });
        cards.set(entry.id, nodes);
        list.append(nodes.card);
      }
      renderExtension(entry, nodes, { running, busy });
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
      if (anyRunning()) {
        schedule();
      }
    }
  }

  async function attention(enabled) {
    if (busy) {
      return;
    }
    busy = true;
    const nodes = cards.get("sage-attention");
    if (nodes?.attentionButton) {
      nodes.attentionButton.disabled = true;
    }
    if (nodes !== undefined) {
      nodes.error.hidden = true;
    }
    try {
      const status = await postJson("/api/models/comfyui/extensions/attention", { enabled });
      render(status);
    } catch (failure) {
      if (nodes !== undefined) {
        nodes.error.textContent = `SageAttention 操作失败：${failure.message}`;
        nodes.error.hidden = false;
        if (nodes.attentionButton !== null) {
          nodes.attentionButton.disabled = false;
        }
      }
    } finally {
      busy = false;
      if (anyRunning()) {
        schedule();
      }
    }
  }

  async function model(extensionId, payload) {
    if (busy) {
      return;
    }
    busy = true;
    const nodes = cards.get(extensionId);
    if (nodes?.modelButton) {
      nodes.modelButton.disabled = true;
    }
    if (nodes !== undefined) {
      nodes.modelError.hidden = true;
    }
    try {
      const status = await postJson("/api/models/comfyui/extensions/model", {
        extensionId,
        ...payload,
      });
      render(status);
      if (status.entries?.find((entry) => entry.id === extensionId)?.model?.task?.running !== true) {
        void reloadModelCatalog();
      }
    } catch (failure) {
      if (nodes !== undefined) {
        nodes.modelError.textContent = `创建失败：${failure.message}`;
        nodes.modelError.hidden = false;
        if (nodes.modelButton !== null) {
          nodes.modelButton.disabled = false;
        }
      }
    } finally {
      busy = false;
      if (anyRunning()) {
        schedule();
      }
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
      summary.textContent = `无法检查加速扩展：${failure.message}`;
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
