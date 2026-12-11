// 生成结果查看：共享结果舞台、详情侧栏与结果操作。

import { postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import {
  copyResultPrompt,
  downloadResultImage,
  replayResult,
  toggleResultFavorite,
  useResultAsReference,
} from "./actions.js";
import { renderFacts, renderLoras } from "./details.js";
import { createResultStage } from "./stage.js";

let current = null;
let stage = null;

function renderDetails() {
  if (current === null) {
    return;
  }
  const { result, index } = current;
  const prompt = result.prompt.trim();
  el.viewerTitle.textContent = prompt === "" ? result.modeLabel || "生成结果" : prompt;
  el.viewerTitle.title = prompt;
  el.viewerIndex.textContent = `${index + 1} / ${result.imageCount}`;
  el.viewerPrompt.textContent = result.prompt;
  el.viewerNegative.textContent = result.negativePrompt;
  el.viewerNegativeBlock.hidden = result.negativePrompt === "";
  el.viewerFavorite.textContent = result.favorite === true ? "已收藏" : "收藏";
  el.viewerFavorite.setAttribute("aria-pressed", String(result.favorite === true));
  el.viewerNsfw.textContent = result.nsfw === true ? "取消 NSFW 标记" : "标记 NSFW";
  el.viewerPrivate.textContent = result.private === true ? "移出私密空间" : "移入私密空间";
  el.viewerMeta.textContent = result.id;
  const media = result.images[index];
  el.viewerReference.disabled = media?.kind === "video" || media?.mime?.startsWith("video/");
  el.viewerReference.title = el.viewerReference.disabled ? "视频不能作为参考图" : "";
  renderFacts(el.viewerFacts, result);
  const hasLoras = renderLoras(el.viewerLoras, result);
  el.viewerLorasBlock.hidden = !hasLoras;
}

function setDetails(visible) {
  el.viewerShell.classList.toggle("details-hidden", !visible);
  el.viewerDetailsToggle.textContent = visible ? "隐藏详情" : "详情";
  el.viewerDetailsToggle.setAttribute("aria-expanded", String(visible));
  requestAnimationFrame(() => {
    if (current !== null) {
      stage?.reset();
    }
  });
}

export function openViewer(result, index) {
  current = { result, index };
  stage?.setResult(result, index);
  renderDetails();
  setDetails(false);
  el.viewerOverlay.hidden = false;
  requestAnimationFrame(() => stage?.reset());
}

export function closeViewer() {
  if (el.viewerOverlay.hidden) {
    return;
  }
  el.viewerOverlay.hidden = true;
  current = null;
}

function move(offset) {
  if (current === null || stage === null) {
    return;
  }
  const next = current.index + offset;
  if (next < 0 || next >= current.result.imageCount) {
    return;
  }
  stage.setIndex(next);
}

async function toggleFavorite() {
  if (current === null) {
    return;
  }
  const updated = await toggleResultFavorite(current.result);
  if (updated !== null) {
    stage?.updateResult(current.result);
    renderDetails();
  }
}

async function deleteCurrent() {
  if (current === null) {
    return;
  }
  const result = current.result;
  const confirmed = window.confirm("删除这次生成结果？\n\n图片与参数记录会从磁盘删除，此操作无法撤销。");
  if (!confirmed) {
    return;
  }
  try {
    await postJson(`/api/results/${result.id}/delete`, {});
    closeViewer();
    document.dispatchEvent(new CustomEvent("result-deleted", { detail: result.id }));
    setStatus("结果已删除", result.id);
  } catch (error) {
    setStatus("删除结果失败", error.message);
  }
}

async function updateViewerFlags(patch) {
  if (current === null) {
    return;
  }
  try {
    const updated = await postJson(`/api/results/${current.result.id}/flags`, patch);
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    Object.assign(current.result, {
      nsfw: updated.nsfw,
      private: updated.private,
      favorite: updated.favorite,
    });
    stage?.updateResult(current.result);
    renderDetails();
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(
      patch.nsfw === true ? "已标记 NSFW" : patch.nsfw === false ? "已取消 NSFW 标记" : patch.private === true ? "已移入私密空间" : "已移出私密空间",
      "",
    );
  } catch (error) {
    setStatus("更新结果标记失败", error.message);
  }
}

export function bindViewer() {
  stage = createResultStage({
    root: el.viewerStage,
    onIndexChange: (index) => {
      if (current !== null) {
        current.index = index;
        renderDetails();
      }
    },
  });

  el.viewerClose.addEventListener("click", closeViewer);
  el.viewerOverlay.addEventListener("click", (event) => {
    if (event.target === el.viewerOverlay) {
      closeViewer();
    }
  });
  el.viewerDetailsToggle.addEventListener("click", () => {
    setDetails(el.viewerShell.classList.contains("details-hidden"));
  });
  el.viewerDownload.addEventListener("click", () => {
    if (current !== null) {
      downloadResultImage(current.result, current.index);
    }
  });
  el.viewerFavorite.addEventListener("click", () => {
    void toggleFavorite();
  });
  el.viewerCopy.addEventListener("click", () => {
    if (current !== null) {
      void copyResultPrompt(current.result);
    }
  });
  el.viewerReference.addEventListener("click", () => {
    if (current !== null) {
      const { result, index } = current;
      closeViewer();
      void useResultAsReference(result, index);
    }
  });
  el.viewerReplay.addEventListener("click", () => {
    if (current !== null) {
      const result = current.result;
      closeViewer();
      void replayResult(result);
    }
  });
  el.viewerDelete.addEventListener("click", () => {
    void deleteCurrent();
  });
  el.viewerNsfw.addEventListener("click", () => {
    if (current !== null) {
      void updateViewerFlags({ nsfw: current.result.nsfw !== true });
    }
  });
  el.viewerPrivate.addEventListener("click", () => {
    if (current !== null) {
      void updateViewerFlags({ private: current.result.private !== true });
    }
  });

  document.addEventListener("nsfw-mode-change", () => {
    if (current !== null) {
      stage?.refreshPrivacy();
    }
  });
  document.addEventListener("nsfw-revealed", (event) => {
    if (current !== null && event.detail === current.result.id) {
      stage?.refreshPrivacy();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (el.viewerOverlay.hidden || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeViewer();
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      stage?.zoomIn();
    } else if (event.key === "-") {
      event.preventDefault();
      stage?.zoomOut();
    } else if (event.key === "0") {
      event.preventDefault();
      stage?.reset();
    } else if (event.key === "1") {
      event.preventDefault();
      stage?.actual();
    } else if (event.key === "f") {
      event.preventDefault();
      void toggleFavorite();
    } else if (event.key === "d") {
      event.preventDefault();
      if (current !== null) {
        downloadResultImage(current.result, current.index);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      move(1);
    }
  });
}
