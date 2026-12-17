// 助手导航操作：打开创作页、内容库（含筛选）、工作流、结果查看器、模型站点与设置。

import { setStatus } from "../../core/dom.js";
import { revealTab } from "../../core/layout.js";
import { setView } from "../../core/views.js";
import { applyLibraryView } from "../../results/gallery.js";
import { applyLibraryScope } from "../../results/gallery-private.js";
import { privateUnlocked } from "../../results/privacy.js";
import { openViewer } from "../../results/viewer.js";
import { openSettings } from "../../settings/index.js";
import { openAssistantSettings } from "../settings.js";
import { fetchResultById, summarizeResult } from "./library.js";

const TAB_LABELS = { compose: "提示词", params: "参数", loras: "LoRA" };

function librarySummary(filters) {
  const parts = [];
  if (typeof filters.query === "string" && filters.query.trim() !== "") {
    parts.push(`关键词 ${filters.query.trim()}`);
  }
  if (filters.favorite_only === true) {
    parts.push("仅收藏");
  }
  if (filters.scope === "private") {
    parts.push("私密空间");
  }
  if (typeof filters.channel === "string" && filters.channel.trim() !== "") {
    parts.push(`通道 ${filters.channel.trim()}`);
  }
  if (["image", "video"].includes(filters.media)) {
    parts.push(filters.media === "video" ? "视频" : "图片");
  }
  if (["sfw", "nsfw"].includes(filters.content)) {
    parts.push(filters.content.toUpperCase());
  }
  if (typeof filters.date_from === "string" && filters.date_from !== "") {
    parts.push(`从 ${filters.date_from}`);
  }
  if (typeof filters.date_to === "string" && filters.date_to !== "") {
    parts.push(`到 ${filters.date_to}`);
  }
  return parts.length === 0 ? "" : `（${parts.join("，")}）`;
}

export async function applyNavigate(args, hooks = {}) {
  const target = args.target;
  if (target === "create") {
    setView("create");
    if (typeof args.tab === "string" && TAB_LABELS[args.tab] !== undefined) {
      revealTab(args.tab);
    }
    hooks.closeAssistant?.();
    return {
      message: typeof args.tab === "string" && TAB_LABELS[args.tab] !== undefined
        ? `已打开创作页 · ${TAB_LABELS[args.tab]}`
        : "已打开创作页",
    };
  }
  if (target === "library") {
    const raw = args.filters !== null && typeof args.filters === "object" ? args.filters : {};
    const filters = {
      query: "",
      favorite_only: false,
      scope: "public",
      media: "all",
      channel: "all",
      content: "all",
      sort: "newest",
      date_from: "",
      date_to: "",
      ...raw,
    };
    await applyLibraryView(filters);
    setView("library");
    const summary = librarySummary(filters);
    setStatus("已打开内容库", summary === "" ? "" : `筛选条件${summary}`);
    hooks.closeAssistant?.();
    return { message: `已打开内容库${summary}` };
  }
  if (target === "workflows") {
    setView("workflows");
    hooks.closeAssistant?.();
    return { message: "已打开工作流页面" };
  }
  if (target === "result") {
    if (typeof args.result_id !== "string" || args.result_id.trim() === "") {
      throw new Error("打开结果查看器需要提供 result_id");
    }
    const result = await fetchResultById(args.result_id);
    const index = args.image_index ?? 0;
    if (!Number.isInteger(index) || index < 0 || index >= result.images.length) {
      throw new Error(`结果 ${result.id} 没有第 ${index + 1} 张图片`);
    }
    if (result.private === true && !privateUnlocked()) {
      throw new Error("该结果在私密空间中，请先在内容库用 PIN 解锁");
    }
    setView("library");
    applyLibraryScope(result.private === true ? "private" : "public", { reload: true });
    openViewer(result, index);
    hooks.closeAssistant?.();
    return { message: `已打开结果：${summarizeResult(result)}` };
  }
  if (target === "model_site") {
    hooks.closeAssistant?.();
    document.dispatchEvent(new CustomEvent("open-model-site"));
    return { message: "已打开模型站点" };
  }
  if (target === "settings") {
    const section = typeof args.section === "string" && args.section.trim() !== "" ? args.section.trim() : "model";
    hooks.closeAssistant?.();
    openSettings(section);
    return { message: `已打开设置（${section}）` };
  }
  if (target === "assistant_settings") {
    hooks.closeAssistant?.();
    openAssistantSettings();
    return { message: "已打开助手设置" };
  }
  throw new Error(`不支持的导航目标：${target}`);
}
