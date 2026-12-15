// Nunchaku 插件一键安装卡片：检查 ComfyUI 插件、运行时与管理员权限。
//
// 状态轮询只更新固定节点,不重建整个卡片;安装进度只显示最后一行,
// 避免 pip 输出和轮询造成页面闪烁。

import { getJson, postJson } from "../core/api.js";
import { isAdmin } from "../core/session.js";
import { create, makeButton } from "../core/ui.js";

const POLL_INTERVAL_MS = 1500;

function lastLine(value) {
  const text = typeof value === "string" ? value : "";
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines.at(-1) ?? "";
}

function render(status, nodes) {
  const { summary, progress, error, actions, installButton, note } = nodes;
  if (status.pluginInstalled && status.backendInstalled) {
    summary.textContent = `已安装 Nunchaku${status.backendVersion === "" ? "" : ` ${status.backendVersion}`} · ${status.comfyuiRunning ? "ComfyUI 运行中" : "ComfyUI 未运行"}。`;
    summary.hidden = false;
    progress.hidden = true;
    error.hidden = true;
    actions.hidden = true;
    return;
  }
  if (status.supported !== true) {
    summary.textContent = `无法安装 Nunchaku：${status.reason || "未检测到 CUDA 或 ROCm 后端"}。当前硬件：${status.hardware || "未知"}。`;
    summary.hidden = false;
    progress.hidden = true;
    error.hidden = true;
    actions.hidden = true;
    return;
  }
  summary.textContent = [
    status.backendLabel || "GPU 后端",
    status.pluginInstalled ? "插件已安装" : "插件未安装",
    status.backendInstalled ? "运行时已安装" : "运行时未安装",
    status.comfyuiHome === "" ? "未找到 ComfyUI" : status.comfyuiHome,
  ].join(" · ");
  summary.hidden = false;
  if (status.install?.running === true) {
    progress.textContent = [status.install.phase, lastLine(status.install.detail)].filter(Boolean).join("\n");
    progress.hidden = false;
    error.hidden = true;
    actions.hidden = true;
    return;
  }
  progress.hidden = true;
  if (status.install?.error) {
    error.textContent = `上次安装失败：${status.install.error}`;
    error.hidden = false;
  } else {
    error.hidden = true;
  }
  actions.hidden = false;
  const admin = isAdmin();
  installButton.hidden = !admin;
  installButton.disabled = false;
  installButton.textContent = status.install?.error ? "重试安装" : "一键安装 Nunchaku";
  note.hidden = !admin;
  note.textContent = admin
    ? `会安装 ${status.backend === "amd" ? "ComfyUI-nunchaku-rocm 与 nunchaku-rocm" : "ComfyUI-nunchaku 与匹配的 Nunchaku wheel"}，并重启 ComfyUI。`
    : "请联系管理员安装 Nunchaku 插件。";
}

export function buildNunchakuInstallCard() {
  const box = create("div", "comfy-attach-warning");
  const summary = create("p", "hint nunchaku-detail", "正在检查 Nunchaku 插件与运行时…");
  const progress = create("pre", "nunchaku-progress", "");
  const error = create("p", "hint danger-text", "");
  const actions = create("div", "nunchaku-actions");
  const installButton = makeButton("一键安装 Nunchaku", "primary tiny", () => {
    void startInstall();
  });
  const note = create("p", "hint", "");
  progress.hidden = true;
  error.hidden = true;
  actions.hidden = true;
  actions.append(installButton, note);
  box.append(create("strong", "", "Nunchaku 加速"), summary, progress, error, actions);
  const nodes = { summary, progress, error, actions, installButton, note };
  let timer = null;
  let loading = false;

  function schedule() {
    if (timer !== null || !box.isConnected) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      void load();
    }, POLL_INTERVAL_MS);
  }

  async function load() {
    if (loading) {
      return;
    }
    loading = true;
    try {
      const status = await getJson("/api/models/comfyui/nunchaku");
      render(status, nodes);
      if (status.install?.running === true) {
        schedule();
      }
    } catch (failure) {
      const message = failure.message.includes("未知接口")
        ? "当前服务进程尚未加载 Nunchaku 安装接口，请重启 iGPU Draw 服务后刷新页面"
        : failure.message;
      error.textContent = `无法检查 Nunchaku：${message}`;
      error.hidden = false;
      progress.hidden = true;
      actions.hidden = true;
    } finally {
      loading = false;
    }
  }

  async function startInstall() {
    installButton.disabled = true;
    error.hidden = true;
    try {
      const status = await postJson("/api/models/comfyui/nunchaku/install", {});
      render(status, nodes);
      if (status.install?.running === true) {
        schedule();
      }
    } catch (failure) {
      installButton.disabled = false;
      error.textContent = `安装启动失败：${failure.message}`;
      error.hidden = false;
    }
  }

  queueMicrotask(() => {
    void load();
  });
  return box;
}
