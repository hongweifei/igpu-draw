// 结果画廊的查询、筛选、选择状态与共享界面同步。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";

export const gallery = {
  offset: 0,
  total: 0,
  loading: false,
  reloadQueued: false,
  favoriteOnly: false,
  contentFilter: "all",
  scope: "public",
  query: "",
  sortMode: "newest",
  mediaFilter: "all",
  channelFilter: "all",
  selectionMode: false,
  bulkBusy: false,
  selectedIds: new Set(),
};

export function formatDuration(milliseconds) {
  const seconds = Number(milliseconds) / 1000;
  return Number.isFinite(seconds) ? `${seconds.toFixed(1)} 秒` : "";
}

export function cardKey(result, index) {
  return `result-${result.id}-${index}`;
}

export function matchesContentFilter(result) {
  if (gallery.contentFilter === "sfw") {
    return result.nsfw !== true;
  }
  if (gallery.contentFilter === "nsfw") {
    return result.nsfw === true;
  }
  return true;
}

export function emptyMessage() {
  if (gallery.query !== "" || gallery.mediaFilter !== "all" || gallery.channelFilter !== "all") {
    return "没有匹配的内容，调整搜索或筛选条件后再试";
  }
  const label = gallery.contentFilter === "nsfw" ? "NSFW" : gallery.contentFilter === "sfw" ? "SFW" : "";
  if (gallery.scope === "private") {
    if (gallery.favoriteOnly) {
      return label === "" ? "私密空间里没有收藏结果" : `私密空间里没有收藏的 ${label} 结果`;
    }
    return label === "" ? "私密空间还没有结果" : `私密空间里没有 ${label} 结果`;
  }
  if (gallery.favoriteOnly) {
    return label === "" ? "收藏结果会显示在这里" : `没有收藏的 ${label} 结果`;
  }
  return label === "" ? "选择模型，写好提示词，然后开始创作" : `没有 ${label} 结果`;
}

export function hasActiveFilters() {
  return gallery.query !== ""
    || gallery.mediaFilter !== "all"
    || gallery.channelFilter !== "all"
    || gallery.contentFilter !== "all"
    || gallery.favoriteOnly;
}

export function matchesLibraryQuery(result) {
  if (gallery.query !== "") {
    const text = [
      result.prompt,
      result.negativePrompt,
      result.presetLabel,
      result.presetId,
      result.channelLabel,
      result.modeLabel,
      result.id,
    ].join(" ").toLowerCase();
    if (!text.includes(gallery.query)) {
      return false;
    }
  }
  if (gallery.mediaFilter === "image" && !result.images.some((item) => item.kind !== "video" && !item.mime?.startsWith("video/"))) {
    return false;
  }
  if (gallery.mediaFilter === "video" && !result.images.some((item) => item.kind === "video" || item.mime?.startsWith("video/"))) {
    return false;
  }
  return gallery.channelFilter === "all" || result.channel === gallery.channelFilter;
}

export function updateContentFilterButtons() {
  for (const button of el.resultContentFilter.querySelectorAll("[data-content]")) {
    const active = button.dataset.content === gallery.contentFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

export function syncLibraryFilterToggle() {
  if (el.libraryFilterToggle === null) {
    return;
  }
  el.libraryFilterToggle.dataset.active = String(hasActiveFilters());
}

export function updateCount() {
  el.resultCount.textContent = state.results === gallery.total
    ? `${gallery.total} 个`
    : `${state.results} / ${gallery.total} 个`;
  document.dispatchEvent(new CustomEvent("result-count-change", { detail: gallery.total }));
  el.emptyState.hidden = state.results > 0;
  el.resultMore.disabled = gallery.loading;
  el.librarySelect.disabled = gallery.total === 0 || gallery.loading;
  if (!gallery.loading && state.results === 0) {
    el.emptyState.querySelector(".empty-sub").textContent = emptyMessage();
  }
  el.emptyAction.hidden = state.view !== "library" || state.results > 0;
  el.emptyAction.textContent = hasActiveFilters() ? "清除筛选" : "去创作";
  syncLibraryFilterToggle();
}

export function updateMediaOptions(media) {
  for (const option of el.libraryMedia.options) {
    if (option.value === "all") {
      option.textContent = `全部类型（${media.all}）`;
    } else if (option.value === "image") {
      option.textContent = `图片（${media.image}）`;
    } else if (option.value === "video") {
      option.textContent = `视频（${media.video}）`;
    }
  }
}

export function updateChannelOptions(channels) {
  el.libraryChannel.replaceChildren();
  const all = document.createElement("option");
  all.value = "all";
  all.textContent = "全部通道";
  el.libraryChannel.append(all);
  for (const channel of channels) {
    const option = document.createElement("option");
    option.value = channel.id;
    option.textContent = `${channel.label}（${channel.count}）`;
    el.libraryChannel.append(option);
  }
  if (!channels.some((channel) => channel.id === gallery.channelFilter)) {
    gallery.channelFilter = "all";
  }
  el.libraryChannel.value = gallery.channelFilter;
}

export function updateSelectionUi() {
  el.libraryBulk.hidden = !gallery.selectionMode;
  el.librarySelectionCount.textContent = `已选 ${gallery.selectedIds.size} 个结果`;
  el.librarySelect.setAttribute("aria-pressed", String(gallery.selectionMode));
  el.librarySelect.textContent = gallery.selectionMode ? "退出选择" : "选择";
  el.gallery.classList.toggle("selection-mode", gallery.selectionMode);
  const noSelection = gallery.selectedIds.size === 0;
  for (const button of [el.libraryFavorite, el.libraryUnfavorite, el.libraryPrivate, el.libraryDelete]) {
    button.disabled = noSelection || gallery.bulkBusy;
  }
  el.libraryPrivate.textContent = gallery.scope === "private" ? "移出私密" : "移入私密";
}

export function setSelectionMode(enabled) {
  gallery.selectionMode = enabled;
  if (!enabled) {
    gallery.selectedIds.clear();
  }
  updateSelectionUi();
  for (const card of el.gallery.querySelectorAll(".card")) {
    const selected = gallery.selectedIds.has(card.dataset.resultId);
    card.classList.toggle("selected", selected);
    const button = card.querySelector(".card-select");
    if (button !== null) {
      button.setAttribute("aria-pressed", String(selected));
      button.textContent = selected ? "✓" : "";
    }
  }
}

export function toggleSelection(resultId) {
  if (gallery.selectedIds.has(resultId)) {
    gallery.selectedIds.delete(resultId);
  } else {
    gallery.selectedIds.add(resultId);
  }
  setSelectionMode(true);
}
