// Nunchaku 插件一键安装卡片：检查 ComfyUI 插件、运行时与管理员权限。

import { getJson, postJson } from "../core/api.js";
import { isAdmin } from "../core/session.js";
import { create, makeButton } from "../core/ui.js";

function render(box, status) {
  box.replaceChildren();
  box.append(create("strong", "", "Nunchaku 加速"));
  if (status === null) {
    box.append(create("p", "hint", "正在检查 Nunchaku 插件与运行时…"));
    return;
  }
  if (status.pluginInstalled && status.backendInstalled) {
    box.append(create(
      "p",
      "hint",
      `已安装 Nunchaku${status.backendVersion === "" ? "" : ` ${status.backendVersion}`} · ${status.comfyuiRunning ? "ComfyUI 运行中" : "ComfyUI 未运行"}。`,
    ));
    return;
  }
  if (status.supported !== true) {
    box.append(create("p", "hint", `Nunchaku 官方仅支持 NVIDIA CUDA；当前硬件：${status.hardware || "未知"}。`));
    return;
  }
  const detail = [
    status.pluginInstalled ? "插件已安装" : "插件未安装",
    status.backendInstalled ? "运行时已安装" : "运行时未安装",
    status.comfyuiHome === "" ? "未找到 ComfyUI" : status.comfyuiHome,
  ].join(" · ");
  box.append(create("p", "hint", detail));
  if (status.install?.running === true) {
    box.append(create("p", "hint", `${status.install.phase} · ${status.install.detail}`));
    return;
  }
  if (status.install?.error) {
    box.append(create("p", "hint danger-text", `上次安装失败：${status.install.error}`));
  }
  if (isAdmin()) {
    const install = makeButton(status.install?.error ? "重试安装" : "一键安装 Nunchaku", "primary tiny", () => {
      install.disabled = true;
      void postJson("/api/models/comfyui/nunchaku/install", {})
        .then((next) => {
          render(box, next);
          if (next.install?.running === true) {
            setTimeout(() => void refresh(box), 1500);
          }
        })
        .catch((error) => {
          install.disabled = false;
          box.append(create("p", "hint danger-text", `安装启动失败：${error.message}`));
        });
    });
    box.append(install);
    box.append(create("p", "hint", "会安装 ComfyUI-nunchaku 插件与匹配的 Nunchaku wheel，并重启 ComfyUI。"));
  } else {
    box.append(create("p", "hint", "请联系管理员安装 Nunchaku 插件。"));
  }
}

async function refresh(box) {
  box.replaceChildren(create("p", "hint", "正在检查 Nunchaku 插件与运行时…"));
  try {
    const status = await getJson("/api/models/comfyui/nunchaku");
    render(box, status);
    if (status.install?.running === true) {
      setTimeout(() => void refresh(box), 1500);
    }
  } catch (error) {
    const message = error.message.includes("未知接口")
      ? "当前服务进程尚未加载 Nunchaku 安装接口，请重启 iGPU Draw 服务后刷新页面"
      : error.message;
    box.replaceChildren(create("p", "hint danger-text", `无法检查 Nunchaku：${message}`));
  }
}

export function buildNunchakuInstallCard() {
  const box = create("div", "comfy-attach-warning");
  void refresh(box);
  return box;
}
