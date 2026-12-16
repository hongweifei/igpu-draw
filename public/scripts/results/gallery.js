// 生成结果画廊：读取服务端持久化清单、分页加载、批量操作与界面事件。
//
// 图片由结果接口直接提供，卡片只保存文本元数据；服务端结果在刷新页面后仍然存在。
// 查询/筛选/选择状态在 gallery-state.js，卡片与菜单在 gallery-cards.js，私密空间在 gallery-private.js。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { state } from "../core/store.js";
import { setView } from "../core/views.js";
import {
  addCards,
  applyNsfwMode,
  closeCardMenu,
  removeResultCards,
  resultCards,
  updateFavoriteCards,
  updateResultFlags,
} from "./gallery-cards.js";
import { applyLibraryScope, startPrivateSpace } from "./gallery-private.js";
import {
  emptyMessage,
  gallery,
  hasActiveFilters,
  matchesContentFilter,
  matchesLibraryQuery,
  setSelectionMode,
  syncLibraryFilterToggle,
  updateChannelOptions,
  updateContentFilterButtons,
  updateCount,
  updateMediaOptions,
  updateSelectionUi,
} from "./gallery-state.js";
import { nsfwMode, setNsfwMode } from "./privacy.js";
import { closeViewer } from "./viewer.js";

let searchTimer = null;

function libraryStage() {
  return el.libraryFilterToggle?.closest(".stage") ?? null;
}

function setLibraryFiltersOpen(open) {
  const stage = libraryStage();
  if (stage === null) {
    return;
  }
  stage.classList.toggle("filters-open", open);
  el.libraryFilterToggle.setAttribute("aria-expanded", String(open));
}

function resetLibraryFilters() {
  gallery.query = "";
  gallery.mediaFilter = "all";
  gallery.channelFilter = "all";
  gallery.contentFilter = "all";
  gallery.favoriteOnly = false;
  gallery.dateFrom = "";
  gallery.dateTo = "";
  el.librarySearch.value = "";
  el.libraryMedia.value = "all";
  el.libraryChannel.value = "all";
  el.resultFavoriteOnly.setAttribute("aria-pressed", "false");
  updateContentFilterButtons();
  void loadResults(true);
}

function localTimeBoundary(value, end) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return "";
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match !== null) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = end
      ? new Date(year, month - 1, day, 23, 59, 59, 999)
      : new Date(year, month - 1, day, 0, 0, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new Error(`日期不合法：${text}`);
    }
    return date.toISOString();
  }
  const time = Date.parse(text);
  if (Number.isNaN(time)) {
    throw new Error(`时间格式不正确：${text}`);
  }
  return new Date(time).toISOString();
}

// 助手导航到内容库时应用筛选并刷新列表；私密空间必须已解锁。
export async function applyLibraryView(filters = {}) {
  if (filters.scope !== undefined) {
    const ok = applyLibraryScope(filters.scope, { reload: false });
    if (!ok) {
      throw new Error("私密空间已锁定，请先在内容库用 PIN 解锁后再查看私密结果");
    }
  }
  if (filters.query !== undefined) {
    gallery.query = String(filters.query).trim();
    el.librarySearch.value = gallery.query;
  }
  if (filters.favorite_only !== undefined) {
    gallery.favoriteOnly = filters.favorite_only === true;
    el.resultFavoriteOnly.setAttribute("aria-pressed", String(gallery.favoriteOnly));
  }
  if (filters.media !== undefined) {
    gallery.mediaFilter = ["all", "image", "video"].includes(filters.media) ? filters.media : "all";
    el.libraryMedia.value = gallery.mediaFilter;
  }
  if (filters.channel !== undefined) {
    gallery.channelFilter = typeof filters.channel === "string" && filters.channel.trim() !== "" ? filters.channel.trim() : "all";
    if ([...el.libraryChannel.options].some((option) => option.value === gallery.channelFilter)) {
      el.libraryChannel.value = gallery.channelFilter;
    }
  }
  if (filters.content !== undefined) {
    gallery.contentFilter = ["all", "sfw", "nsfw"].includes(filters.content) ? filters.content : "all";
    updateContentFilterButtons();
  }
  if (filters.sort !== undefined) {
    gallery.sortMode = ["newest", "oldest", "duration", "resolution"].includes(filters.sort) ? filters.sort : "newest";
    el.librarySort.value = gallery.sortMode;
  }
  if (filters.date_from !== undefined) {
    gallery.dateFrom = localTimeBoundary(filters.date_from, false);
  }
  if (filters.date_to !== undefined) {
    gallery.dateTo = localTimeBoundary(filters.date_to, true);
  }
  if (gallery.dateFrom !== "" && gallery.dateTo !== "" && gallery.dateFrom > gallery.dateTo) {
    throw new Error("起始日期不能晚于结束日期");
  }
  gallery.offset = 0;
  await loadResults(true);
}

export function addSavedResult(result) {
  if ((result.private === true) !== (gallery.scope === "private")) {
    return;
  }
  if (gallery.favoriteOnly && result.favorite !== true) {
    return;
  }
  if (!matchesContentFilter(result) || !matchesLibraryQuery(result)) {
    return;
  }
  if (state.view === "library" && gallery.sortMode !== "newest") {
    void loadResults(true);
    return;
  }
  gallery.total += result.images.length;
  addCards(result, gallery.sortMode === "newest");
}

async function loadResults(reset) {
  if (gallery.loading) {
    if (reset) {
      gallery.reloadQueued = true;
    }
    return;
  }
  gallery.loading = true;
  el.resultFavoriteOnly.disabled = true;
  el.libraryRefresh.disabled = true;
  if (reset) {
    gallery.offset = 0;
    gallery.total = 0;
    el.gallery.innerHTML = "";
    el.gallery.scrollTop = 0;
    state.results = 0;
    setSelectionMode(false);
    updateCount();
    el.emptyState.querySelector(".empty-sub").textContent = "正在读取历史结果";
  }
  try {
    const params = new URLSearchParams({ limit: "60", offset: String(gallery.offset), sort: gallery.sortMode });
    if (gallery.query !== "") {
      params.set("q", gallery.query);
    }
    if (gallery.favoriteOnly) {
      params.set("favorite", "true");
    }
    if (gallery.contentFilter !== "all") {
      params.set("content", gallery.contentFilter);
    }
    if (gallery.mediaFilter !== "all") {
      params.set("media", gallery.mediaFilter);
    }
    if (gallery.channelFilter !== "all") {
      params.set("channel", gallery.channelFilter);
    }
    if (gallery.scope === "private") {
      params.set("scope", "private");
    }
    if (gallery.dateFrom !== "") {
      params.set("from", gallery.dateFrom);
    }
    if (gallery.dateTo !== "") {
      params.set("to", gallery.dateTo);
    }
    const payload = await getJson(`/api/results?${params.toString()}`);
    const items = payload.items ?? [];
    for (const result of items) {
      addCards(result, false);
    }
    gallery.offset = (Number(payload.offset) || 0) + items.length;
    gallery.total = Number(payload.mediaTotal) || 0;
    updateChannelOptions(payload.facets?.channels ?? []);
    updateMediaOptions(payload.facets?.media ?? { all: 0, image: 0, video: 0 });
    el.resultMore.hidden = payload.nextOffset === null || payload.nextOffset === undefined;
    el.resultMore.textContent = `加载更多 · 已显示 ${state.results} / ${gallery.total}`;
    updateCount();
    if (state.results === 0) {
      el.emptyState.querySelector(".empty-sub").textContent = emptyMessage();
    }
  } catch (error) {
    setStatus("读取生成结果失败", error.message);
    el.emptyState.querySelector(".empty-sub").textContent = "读取历史结果失败";
  } finally {
    gallery.loading = false;
    el.resultFavoriteOnly.disabled = false;
    el.libraryRefresh.disabled = false;
    updateCount();
    if (gallery.reloadQueued) {
      gallery.reloadQueued = false;
      void loadResults(true);
    }
  }
}

async function loadMoreResults() {
  await loadResults(false);
}

export async function clearResults() {
  if (state.results === 0) {
    return;
  }
  const label = gallery.scope === "private" ? "私密空间" : "公开结果";
  const confirmed = window.confirm(`清空${label}？\n\n图片与参数记录会从磁盘删除，此操作无法撤销。`);
  if (!confirmed) {
    return;
  }
  try {
    const result = await postJson("/api/results/clear", { scope: gallery.scope });
    el.gallery.innerHTML = "";
    state.results = 0;
    gallery.total = 0;
    gallery.offset = 0;
    setSelectionMode(false);
    el.resultMore.hidden = true;
    updateCount();
    closeViewer();
    setStatus("结果已清空", `删除 ${result.removed ?? 0} 条记录`);
  } catch (error) {
    setStatus("清空结果失败", error.message);
  }
}

async function runBulk(action, message) {
  if (gallery.bulkBusy || gallery.selectedIds.size === 0) {
    return;
  }
  gallery.bulkBusy = true;
  updateSelectionUi();
  const ids = [...gallery.selectedIds];
  try {
    await action(ids);
    setSelectionMode(false);
    await loadResults(true);
    setStatus(message, `${ids.length} 个结果`);
  } catch (error) {
    setStatus("批量操作失败", error.message);
    await loadResults(true);
  } finally {
    gallery.bulkBusy = false;
    updateSelectionUi();
  }
}

function bulkFavorite(favorite) {
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/favorite`, { favorite })));
  }, favorite ? "已收藏所选结果" : "已取消收藏所选结果");
}

function bulkPrivate() {
  const target = gallery.scope !== "private";
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/flags`, { private: target })));
  }, target ? "已移入私密空间" : "已移出私密空间");
}

function bulkDelete() {
  if (gallery.selectedIds.size === 0) {
    return;
  }
  const confirmed = window.confirm(`删除所选 ${gallery.selectedIds.size} 个结果？\n\n图片、视频与参数记录会从磁盘删除，此操作无法撤销。`);
  if (!confirmed) {
    return;
  }
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/delete`, {})));
  }, "已删除所选结果");
}

export function startGallery() {
  document.addEventListener("node-changed", () => {
    setSelectionMode(false);
    closeViewer();
    closeCardMenu();
    void loadResults(true);
  });
  document.addEventListener("result-updated", (event) => {
    const result = event.detail;
    if (result === null || typeof result !== "object") {
      return;
    }
    updateFavoriteCards(result);
    updateResultFlags(result);
    if ((result.private === true) !== (gallery.scope === "private")) {
      removeResultCards(result.id);
      updateCount();
      return;
    }
    if (gallery.favoriteOnly && result.favorite !== true) {
      removeResultCards(result.id);
      updateCount();
      return;
    }
    if (!matchesContentFilter(result)) {
      removeResultCards(result.id);
      updateCount();
    }
  });
  document.addEventListener("nsfw-mode-change", () => {
    el.resultNsfwMode.value = nsfwMode();
    applyNsfwMode();
  });
  document.addEventListener("nsfw-revealed", (event) => {
    const id = event.detail;
    if (typeof id !== "string") {
      return;
    }
    const result = resultCards(id)[0]?._result;
    if (result !== undefined) {
      updateResultFlags(result);
    }
  });
  document.addEventListener("result-deleted", (event) => {
    const id = typeof event.detail === "string" ? event.detail : event.detail?.id;
    if (id !== undefined) {
      removeResultCards(id);
    }
  });
  el.resultMore.addEventListener("click", () => {
    void loadMoreResults();
  });
  el.librarySearch.addEventListener("input", () => {
    if (searchTimer !== null) {
      clearTimeout(searchTimer);
    }
    searchTimer = setTimeout(() => {
      searchTimer = null;
      gallery.query = el.librarySearch.value.trim();
      void loadResults(true);
    }, 220);
  });
  el.libraryFilterToggle.addEventListener("click", () => {
    const stage = libraryStage();
    setLibraryFiltersOpen(stage !== null && !stage.classList.contains("filters-open"));
  });
  document.addEventListener("view-change", () => {
    setLibraryFiltersOpen(false);
    updateCount();
  });
  el.librarySort.addEventListener("change", () => {
    gallery.sortMode = el.librarySort.value;
    void loadResults(true);
  });
  el.libraryMedia.addEventListener("change", () => {
    gallery.mediaFilter = el.libraryMedia.value;
    void loadResults(true);
  });
  el.libraryChannel.addEventListener("change", () => {
    gallery.channelFilter = el.libraryChannel.value;
    void loadResults(true);
  });
  el.libraryRefresh.addEventListener("click", () => {
    void loadResults(true);
  });
  el.librarySelect.addEventListener("click", () => {
    setSelectionMode(!gallery.selectionMode);
  });
  el.libraryCancelSelection.addEventListener("click", () => {
    setSelectionMode(false);
  });
  el.libraryFavorite.addEventListener("click", () => {
    bulkFavorite(true);
  });
  el.libraryUnfavorite.addEventListener("click", () => {
    bulkFavorite(false);
  });
  el.libraryPrivate.addEventListener("click", () => {
    bulkPrivate();
  });
  el.libraryDelete.addEventListener("click", () => {
    bulkDelete();
  });
  el.emptyAction.addEventListener("click", () => {
    if (hasActiveFilters()) {
      resetLibraryFilters();
    } else {
      setView("create");
    }
  });
  el.resultFavoriteOnly.addEventListener("click", () => {
    if (gallery.loading) {
      return;
    }
    gallery.favoriteOnly = !gallery.favoriteOnly;
    el.resultFavoriteOnly.setAttribute("aria-pressed", String(gallery.favoriteOnly));
    void loadResults(true);
  });
  el.resultContentFilter.addEventListener("click", (event) => {
    const button = event.target.closest("[data-content]");
    if (button === null || gallery.loading || button.dataset.content === gallery.contentFilter) {
      return;
    }
    gallery.contentFilter = button.dataset.content;
    updateContentFilterButtons();
    void loadResults(true);
  });
  document.addEventListener("pointerdown", (event) => {
    if (el.cardMenu.hidden) {
      return;
    }
    if (event.target.closest("#cardMenu") !== null || event.target.closest(".card-menu-button") !== null) {
      return;
    }
    closeCardMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (!el.cardMenu.hidden) {
      closeCardMenu();
      return;
    }
    if (el.privateOverlay.hidden && libraryStage()?.classList.contains("filters-open") === true) {
      setLibraryFiltersOpen(false);
      el.libraryFilterToggle.focus();
      return;
    }
    if (gallery.selectionMode && el.privateOverlay.hidden) {
      setSelectionMode(false);
    }
  });
  window.addEventListener("resize", closeCardMenu);
  document.addEventListener("scroll", closeCardMenu, true);
  updateContentFilterButtons();
  el.resultNsfwMode.value = nsfwMode();
  el.resultNsfwMode.addEventListener("change", () => {
    setNsfwMode(el.resultNsfwMode.value);
  });
  startPrivateSpace(() => void loadResults(true));
  updateSelectionUi();
  syncLibraryFilterToggle();
  void loadResults(true);
}
