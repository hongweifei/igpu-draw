// 创作画布：最近一次生成结果的缩放、拖动、详情与图像创作操作。

import { getJson } from "../core/api.js";
import { el } from "../core/dom.js";
import { revealTab } from "../core/layout.js";
import { currentPreset, state } from "../core/store.js";
import { create } from "../core/ui.js";
import { setView } from "../core/views.js";
import {
  downloadResultImage,
  replayResult,
  toggleResultFavorite,
  useResultAsReference,
} from "../results/actions.js";
import { renderDetailContent } from "../results/details.js";
import { createResultStage } from "../results/stage.js";

let latest = null;
let latestIndex = 0;
let ticket = 0;
let stage = null;
let actionsHost = null;
let noteHost = null;
let detailHost = null;
let detailBody = null;
let infoHost = null;
let detailsOpen = false;

const narrowDetails = window.matchMedia("(max-width: 720px)");

function placeActions() {
  if (actionsHost === null) {
    return;
  }
  if (detailsOpen && narrowDetails.matches && detailHost !== null) {
    detailHost.prepend(actionsHost);
  } else if (infoHost !== null && actionsHost.parentElement !== infoHost) {
    infoHost.append(actionsHost);
  }
}

function formatDuration(milliseconds) {
  const seconds = Number(milliseconds) / 1000;
  return Number.isFinite(seconds) ? `${seconds.toFixed(1)} 秒` : "";
}

function buildEmpty() {
  const box = create("div", "creation-empty");
  const art = create("div", "creation-empty-art");
  art.setAttribute("aria-hidden", "true");
  art.innerHTML = `
    <svg viewBox="0 0 64 64" fill="none">
      <rect x="8.5" y="13.5" width="47" height="38" rx="11" stroke="currentColor" stroke-width="2.5"/>
      <circle cx="23" cy="26" r="4" fill="currentColor"/>
      <path d="M12 45l12-12 8 8 6-6 14 12" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M50 9l1.8 4.2L56 15l-4.2 1.8L50 21l-1.8-4.2L44 15l4.2-1.8L50 9z" fill="currentColor"/>
    </svg>
  `;
  const title = create("p", "creation-empty-title", "让想法变成画面");
  const hint = create(
    "p",
    "hint",
    "在右侧写下提示词，选择模型、尺寸与参数。生成进度、实时预览和完成的作品都会出现在这里。",
  );
  const action = create("button", "primary small creation-empty-action", "开始写提示词");
  action.type = "button";
  action.addEventListener("click", () => {
    revealTab("compose");
    el.prompt.focus({ preventScroll: true });
    el.prompt.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  box.append(art, title, hint, action);
  return box;
}

function ensureStage() {
  if (stage === null) {
    stage = createResultStage({
      showIndex: true,
      onIndexChange: (index) => {
        latestIndex = index;
        updateDetails();
      },
    });
  }
  return stage;
}

function updateDetails() {
  if (detailsOpen && detailBody !== null && latest !== null) {
    renderDetailContent(detailBody, latest);
  }
  placeActions();
}

function syncDetailsAvailability() {
  el.creationDetails.disabled = latest === null || state.busy;
  el.creationViewport.classList.toggle("is-busy", state.busy);
  if (state.busy && detailsOpen) {
    setDetails(false);
  }
}

function setDetails(open) {
  detailsOpen = open;
  const frame = el.creationOutput.querySelector(".creation-result");
  frame?.classList.toggle("details-open", open);
  el.creationDetails.textContent = open ? "隐藏详情" : "详情";
  el.creationDetails.setAttribute("aria-pressed", String(open));
  if (open) {
    updateDetails();
  }
  placeActions();
  requestAnimationFrame(() => stage?.reset());
}

function actionButton(label, title, handler) {
  const button = create("button", "ghost small", label);
  button.type = "button";
  button.title = title;
  button.addEventListener("click", handler);
  return button;
}

function fillActions(result) {
  const preset = currentPreset();
  const referenceSupported = preset !== null && preset.referenceLimit > 0;
  const maskSupported = preset !== null && preset.mask === true;
  actionsHost.replaceChildren();

  const currentMedia = result.images[stage.index()];
  const video = currentMedia?.kind === "video" || currentMedia?.mime?.startsWith("video/");
  const img2img = actionButton(
    "图生图",
    video ? "视频不能作为参考图" : referenceSupported ? "把当前图片用作参考图，切换到图生图" : "当前模型不支持参考图，请先选择支持图生图的模型",
    () => {
      void useResultAsReference(result, stage.index(), "edits");
    },
  );
  img2img.disabled = !referenceSupported || video;
  const inpaint = actionButton(
    "局部重绘",
    maskSupported ? "把当前图片用作底图，切换到局部重绘" : "当前模型不支持蒙版，请先选择支持局部重绘的模型",
    () => {
      void useResultAsReference(result, stage.index(), "inpaint");
    },
  );
  inpaint.disabled = !maskSupported || video;
  const favorite = actionButton(
    result.favorite === true ? "已收藏" : "收藏",
    "收藏或取消收藏这张结果",
    () => {
      void toggleResultFavorite(result);
    },
  );
  favorite.setAttribute("aria-pressed", String(result.favorite === true));
  actionsHost.append(
    img2img,
    inpaint,
    actionButton("复用参数", "回填这张结果的模型、尺寸、提示词与种子", () => {
      void replayResult(result);
    }),
    favorite,
    actionButton("下载", "下载当前图片", () => {
      downloadResultImage(result, stage.index());
    }),
  );

  const missing = [];
  if (!referenceSupported) {
    missing.push("参考图");
  }
  if (!maskSupported) {
    missing.push("蒙版");
  }
  noteHost.hidden = missing.length === 0;
  noteHost.textContent = missing.length === 0
    ? ""
    : `当前模型不支持${missing.join("与")}；可在顶栏切换支持图像编辑的模型。`;
}

function buildFrame(result) {
  const frame = create("div", detailsOpen ? "creation-result details-open" : "creation-result");
  const body = create("div", "creation-body");
  const stageHost = create("div", "creation-stage-host");
  stageHost.append(ensureStage().root);
  body.append(stageHost);
  detailHost = create("aside", "viewer-detail creation-detail");
  detailBody = create("div", "creation-detail-body");
  detailHost.append(detailBody);
  if (detailsOpen) {
    renderDetailContent(detailBody, result);
  }

  const info = create("div", "creation-result-info");
  const copy = create("div", "creation-result-copy");
  copy.append(
    create("p", "creation-result-prompt", result.prompt || "无提示词"),
    create(
      "p",
      "creation-result-meta",
      [
        result.presetLabel,
        `${result.width}×${result.height}`,
        `总用时 ${formatDuration(result.durationMs)}`,
        `种子 ${result.seed}`,
      ].filter((value) => typeof value === "string" && value !== "").join(" · "),
    ),
    noteHost = create("p", "creation-capability-note"),
  );
  actionsHost = create("div", "creation-result-actions");
  fillActions(result);
  infoHost = info;
  info.append(copy, actionsHost);
  frame.append(body, info, detailHost);
  placeActions();
  return frame;
}

function render() {
  if (latest === null) {
    el.creationOutput.replaceChildren(buildEmpty());
    syncDetailsAvailability();
    return;
  }
  latestIndex = Math.min(Math.max(latestIndex, 0), latest.images.length - 1);
  const frame = buildFrame(latest);
  el.creationOutput.replaceChildren(frame);
  syncDetailsAvailability();
  stage.setResult(latest, latestIndex);
}

async function refresh() {
  const current = ++ticket;
  try {
    const payload = await getJson("/api/results?limit=1&content=all&scope=public");
    if (current !== ticket) {
      return;
    }
    const previousId = latest?.id;
    const next = payload.items?.[0] ?? null;
    latest = next;
    if (latest?.id !== previousId) {
      latestIndex = 0;
      render();
      return;
    }
    if (latest === null) {
      render();
      return;
    }
    stage.updateResult(latest);
    fillActions(latest);
    updateDetails();
  } catch (error) {
    if (current !== ticket) {
      return;
    }
    latest = null;
    el.creationOutput.replaceChildren(
      create("p", "resource-empty", `最近结果读取失败：${error.message}`),
    );
    syncDetailsAvailability();
  }
}

export function startCreationCanvas() {
  el.creationLibrary.addEventListener("click", () => {
    setView("library");
  });
  el.creationDetails.addEventListener("click", () => {
    if (latest !== null) {
      setDetails(!detailsOpen);
    }
  });
  narrowDetails.addEventListener("change", () => {
    if (detailsOpen) {
      placeActions();
    }
  });
  document.addEventListener("result-saved", (event) => {
    const result = event.detail;
    if (result !== null && typeof result === "object") {
      ticket += 1;
      latest = result;
      latestIndex = 0;
      render();
    }
  });
  document.addEventListener("result-updated", (event) => {
    const result = event.detail;
    if (result === null || typeof result !== "object" || result.id !== latest?.id) {
      return;
    }
    if (result.private === true) {
      void refresh();
      return;
    }
    latest = result;
    stage.updateResult(result);
    fillActions(result);
    updateDetails();
  });
  document.addEventListener("result-deleted", (event) => {
    const id = typeof event.detail === "string" ? event.detail : event.detail?.id;
    if (id !== undefined && id === latest?.id) {
      void refresh();
    }
  });
  document.addEventListener("nsfw-mode-change", () => {
    stage?.refreshPrivacy();
  });
  document.addEventListener("preview-begin", () => {
    if (latest === null) {
      const frame = create("div", "creation-result");
      const body = create("div", "creation-body");
      const host = create("div", "creation-stage-host");
      host.append(ensureStage().root);
      body.append(host);
      frame.append(body);
      el.creationOutput.replaceChildren(frame);
    }
    ensureStage().beginPreview();
  });
  document.addEventListener("preview-frame", (event) => {
    stage?.setPreview(event.detail.src);
  });
  document.addEventListener("preview-end", () => {
    stage?.endPreview();
    if (latest === null) {
      render();
    }
  });
  document.addEventListener("model-selected", () => {
    if (latest !== null) {
      fillActions(latest);
    }
  });
  document.addEventListener("job-state-change", () => {
    syncDetailsAvailability();
  });
  document.addEventListener("view-change", (event) => {
    if (event.detail === "create") {
      void refresh();
    }
  });
  void refresh();
}
