// 启动初始化层：在读取硬件、推理引擎与模型目录期间显示真实进度。
//
// 这里只负责启动探测的状态展示；GPU 内核优化由具体推理引擎在启动时完成。

const overlay = document.getElementById("bootOverlay");
const titleElement = document.getElementById("bootTitle");
const detailElement = document.getElementById("bootDetail");
const MINIMUM_VISIBLE_MS = 650;
let shownAt = 0;

export function showBoot(title = "正在初始化硬件", detail = "正在检测 GPU、驱动与推理引擎…") {
  if (overlay === null) {
    return;
  }
  shownAt = performance.now();
  titleElement.textContent = title;
  detailElement.textContent = detail;
  overlay.hidden = false;
  document.body.classList.add("boot-loading");
}

export function updateBoot(title, detail) {
  if (titleElement !== null) {
    titleElement.textContent = title;
  }
  if (detailElement !== null) {
    detailElement.textContent = detail;
  }
}

export async function finishBoot() {
  if (overlay === null || overlay.hidden) {
    return;
  }
  const remaining = MINIMUM_VISIBLE_MS - (performance.now() - shownAt);
  if (remaining > 0) {
    await new Promise((resolve) => setTimeout(resolve, remaining));
  }
  overlay.hidden = true;
  document.body.classList.remove("boot-loading");
}
