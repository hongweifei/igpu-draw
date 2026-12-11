// 生成结果画廊：读取服务端持久化清单、分页加载、卡片操作与清空。
//
// 图片由结果接口直接提供，卡片只保存文本元数据；服务端结果在刷新页面后仍然存在。

import { getJson, postJson } from "../core/api.js";
import { channelLabel } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { copyResultPrompt, downloadResultImage, replayResult, useResultAsReference } from "./actions.js";
import { state } from "../core/store.js";
import { create } from "../core/ui.js";
import { setView } from "../core/views.js";
import { closeViewer, openViewer } from "./viewer.js";
import {
  hasPrivatePin,
  isNsfwHidden,
  nsfwMode,
  privateUnlocked,
  revealNsfw,
  setNsfwMode,
  setPrivatePin,
  setPrivateUnlocked,
  verifyPrivatePin,
} from "./privacy.js";

let offset = 0;
let total = 0;
let loading = false;
let reloadQueued = false;
let favoriteOnly = false;
let contentFilter = "all";
let scope = "public";
let query = "";
let sortMode = "newest";
let mediaFilter = "all";
let channelFilter = "all";
let selectionMode = false;
let bulkBusy = false;
let selectedIds = new Set();
let searchTimer = null;
let channelOptions = [];

function formatDuration(milliseconds) {
  const seconds = Number(milliseconds) / 1000;
  return Number.isFinite(seconds) ? `${seconds.toFixed(1)} 秒` : "";
}

function cardKey(result, index) {
  return `result-${result.id}-${index}`;
}

function matchesContentFilter(result) {
  if (contentFilter === "sfw") {
    return result.nsfw !== true;
  }
  if (contentFilter === "nsfw") {
    return result.nsfw === true;
  }
  return true;
}

function emptyMessage() {
  if (query !== "" || mediaFilter !== "all" || channelFilter !== "all") {
    return "没有匹配的内容，调整搜索或筛选条件后再试";
  }
  const label = contentFilter === "nsfw" ? "NSFW" : contentFilter === "sfw" ? "SFW" : "";
  if (scope === "private") {
    if (favoriteOnly) {
      return label === "" ? "私密空间里没有收藏结果" : `私密空间里没有收藏的 ${label} 结果`;
    }
    return label === "" ? "私密空间还没有结果" : `私密空间里没有 ${label} 结果`;
  }
  if (favoriteOnly) {
    return label === "" ? "收藏结果会显示在这里" : `没有收藏的 ${label} 结果`;
  }
  return label === "" ? "选择模型，写好提示词，然后开始创作" : `没有 ${label} 结果`;
}

function updateContentFilterButtons() {
  for (const button of el.resultContentFilter.querySelectorAll("[data-content]")) {
    const active = button.dataset.content === contentFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function updateCount() {
  el.resultCount.textContent = state.results === total ? `${total} 个` : `${state.results} / ${total} 个`;
  document.dispatchEvent(new CustomEvent("result-count-change", { detail: total }));
  el.emptyState.hidden = state.results > 0;
  el.resultMore.disabled = loading;
  el.librarySelect.disabled = total === 0 || loading;
  if (!loading && state.results === 0) {
    el.emptyState.querySelector(".empty-sub").textContent = emptyMessage();
  }
  el.emptyAction.hidden = state.view !== "library" || state.results > 0;
  el.emptyAction.textContent = hasActiveFilters() ? "清除筛选" : "去创作";
}

function hasActiveFilters() {
  return query !== "" || mediaFilter !== "all" || channelFilter !== "all" || contentFilter !== "all" || favoriteOnly;
}

function resetLibraryFilters() {
  query = "";
  mediaFilter = "all";
  channelFilter = "all";
  contentFilter = "all";
  favoriteOnly = false;
  el.librarySearch.value = "";
  el.libraryMedia.value = "all";
  el.libraryChannel.value = "all";
  el.resultFavoriteOnly.setAttribute("aria-pressed", "false");
  updateContentFilterButtons();
  void loadResults(true);
}

function updateMediaOptions(media) {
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

function updateChannelOptions(channels) {
  channelOptions = channels;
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
  if (!channels.some((channel) => channel.id === channelFilter)) {
    channelFilter = "all";
  }
  el.libraryChannel.value = channelFilter;
}

function updateSelectionUi() {
  el.libraryBulk.hidden = !selectionMode;
  el.librarySelectionCount.textContent = `已选 ${selectedIds.size} 个结果`;
  el.librarySelect.setAttribute("aria-pressed", String(selectionMode));
  el.librarySelect.textContent = selectionMode ? "退出选择" : "选择";
  el.gallery.classList.toggle("selection-mode", selectionMode);
  const noSelection = selectedIds.size === 0;
  for (const button of [el.libraryFavorite, el.libraryUnfavorite, el.libraryPrivate, el.libraryDelete]) {
    button.disabled = noSelection || bulkBusy;
  }
  el.libraryPrivate.textContent = scope === "private" ? "移出私密" : "移入私密";
}

function setSelectionMode(enabled) {
  selectionMode = enabled;
  if (!enabled) {
    selectedIds.clear();
  }
  updateSelectionUi();
  for (const card of el.gallery.querySelectorAll(".card")) {
    const selected = selectedIds.has(card.dataset.resultId);
    card.classList.toggle("selected", selected);
    const button = card.querySelector(".card-select");
    if (button !== null) {
      button.setAttribute("aria-pressed", String(selected));
      button.textContent = selected ? "✓" : "";
    }
  }
}

function toggleSelection(resultId) {
  if (selectedIds.has(resultId)) {
    selectedIds.delete(resultId);
  } else {
    selectedIds.add(resultId);
  }
  setSelectionMode(true);
}

function createFavorite() {
  const favorite = create("span", "card-favorite", "★");
  favorite.title = "已收藏";
  return favorite;
}

function applyCardPrivacy(card, result = card._result) {
  if (result === undefined || result === null) {
    return;
  }
  const cover = card.querySelector(".card-nsfw-cover");
  const media = card.querySelector(".card-media img, .card-media video");
  const tag = card.querySelector(".card-nsfw-tag");
  if (tag !== null) {
    tag.hidden = result.nsfw !== true;
  }
  if (cover === null || media === null) {
    return;
  }
  const hidden = isNsfwHidden(result);
  cover.hidden = !hidden;
  const source = media.dataset.src;
  if (source !== undefined && media.getAttribute("src") !== source) {
    media.src = source;
  }
  media.hidden = false;
  media.classList.toggle("card-image-blurred", hidden);
}

function updateResultFlags(result) {
  for (const card of resultCards(result.id)) {
    card._result = result;
    applyCardPrivacy(card, result);
  }
}

function createCard(result, index) {
  const image = result.images[index];
  const card = create("article", "card");
  card.dataset.resultId = result.id;
  card.dataset.imageIndex = String(index);
  card.dataset.key = cardKey(result, index);

  const media = create("div", "card-media");
  const isVideo = image.kind === "video" || image.mime?.startsWith("video/");
  const preview = isVideo ? create("video") : create("img");
  preview.dataset.src = image.url;
  preview.src = image.url;
  if (isVideo) {
    preview.muted = true;
    preview.loop = true;
    preview.playsInline = true;
    preview.preload = "metadata";
  } else {
    preview.alt = result.prompt === "" ? result.modeLabel : result.prompt;
    preview.loading = "lazy";
    preview.decoding = "async";
  }
  media.tabIndex = 0;
  media.setAttribute("role", "button");
  media.setAttribute("aria-label", "查看生成详情");
  const menuButton = create("button", "card-menu-button", "⋯");
  menuButton.type = "button";
  menuButton.setAttribute("aria-label", "结果操作菜单");
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    openCardMenu(result, index, menuButton);
  });
  menuButton.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
    }
  });
  const select = create("button", "card-select", selectedIds.has(result.id) ? "✓" : "");
  select.type = "button";
  select.setAttribute("aria-label", "选择此结果");
  select.setAttribute("aria-pressed", String(selectedIds.has(result.id)));
  select.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleSelection(result.id);
  });
  const nsfwCover = create("div", "card-nsfw-cover");
  nsfwCover.append(
    create("span", "card-nsfw-label", "NSFW"),
    create("span", "card-nsfw-hint", "点击显示"),
  );
  nsfwCover.hidden = true;
  const reveal = () => {
    revealNsfw(result.id);
    for (const item of resultCards(result.id)) {
      applyCardPrivacy(item, result);
    }
  };
  nsfwCover.addEventListener("click", (event) => {
    event.stopPropagation();
    reveal();
  });
  media.append(select, preview, create("span", "card-badge", channelLabel(result.channel)), nsfwCover, menuButton);
  if (result.favorite === true) {
    media.append(createFavorite());
  }
  const view = () => openViewer(result, index);
  media.addEventListener("click", (event) => {
    if (event.target.closest(".card-nsfw-cover") !== null || event.target.closest(".card-select") !== null) {
      return;
    }
    if (selectionMode) {
      toggleSelection(result.id);
      return;
    }
    if (isNsfwHidden(result)) {
      reveal();
      return;
    }
    view();
  });
  media.addEventListener("keydown", (event) => {
    if (event.target !== media) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (isNsfwHidden(result)) {
        reveal();
      } else {
        view();
      }
    }
  });

  const info = create("div", "card-meta");
  info.append(
    create("span", "", `${isVideo ? "视频" : "图片"} · ${result.presetLabel}`),
    create("span", "", `${result.width}×${result.height} · ${formatDuration(result.durationMs)}`),
    create("span", "", `种子 ${result.seed}`),
  );
  if (result.imageCount > 1) {
    info.append(create("span", "", `第 ${index + 1} / ${result.imageCount} 个`));
  }
  const nsfwTag = create("span", "card-nsfw-tag", "NSFW");
  nsfwTag.hidden = result.nsfw !== true;
  media.append(nsfwTag);

  const prompt = create("p", "card-prompt", result.prompt);
  card._result = result;
  card.classList.toggle("selected", selectedIds.has(result.id));
  card.append(media, info, prompt);
  applyCardPrivacy(card, result);
  return card;
}

let menuButton = null;

function closeCardMenu() {
  if (el.cardMenu.hidden) {
    return;
  }
  el.cardMenu.hidden = true;
  el.cardMenu.innerHTML = "";
  if (menuButton !== null) {
    menuButton.setAttribute("aria-expanded", "false");
  }
  menuButton = null;
}

function menuItem(label, action, className = "") {
  const button = create("button", `card-menu-item ${className}`.trim(), label);
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.addEventListener("click", () => {
    closeCardMenu();
    action();
  });
  el.cardMenu.append(button);
  return button;
}

function openCardMenu(result, index, button) {
  if (menuButton === button) {
    closeCardMenu();
    return;
  }
  closeCardMenu();
  menuButton = button;
  button.setAttribute("aria-expanded", "true");
  el.cardMenu.innerHTML = "";
  menuItem("下载", () => downloadResultImage(result, index));
  menuItem("复制提示词", () => {
    void copyResultPrompt(result);
  });
  const media = result.images[index];
  if (media.kind !== "video" && !media.mime?.startsWith("video/")) {
    menuItem("作参考图", () => {
      void useResultAsReference(result, index);
    });
  }
  menuItem("复用参数", () => {
    void replayResult(result);
  });
  const divider = create("div", "card-menu-divider");
  divider.setAttribute("role", "separator");
  el.cardMenu.append(divider);
  menuItem(result.nsfw === true ? "取消 NSFW 标记" : "标记为 NSFW", () => {
    void updateCardFlags(result, { nsfw: result.nsfw !== true });
  });
  menuItem("重新判断 NSFW", () => {
    void reclassifyCard(result);
  });
  menuItem(result.private === true ? "移出私密空间" : "移入私密空间", () => {
    void updateCardFlags(result, { private: result.private !== true });
  });
  menuItem(result.favorite === true ? "取消收藏" : "收藏", () => {
    void toggleCardFavorite(result);
  });
  menuItem("删除结果", () => {
    void deleteCardResult(result);
  }, "danger-text");
  el.cardMenu.hidden = false;
  const anchor = button.getBoundingClientRect();
  const panel = el.cardMenu.getBoundingClientRect();
  const left = Math.min(
    window.innerWidth - panel.width - 8,
    Math.max(8, anchor.right - panel.width),
  );
  const below = anchor.bottom + 6;
  const top = below + panel.height > window.innerHeight - 8
    ? Math.max(8, anchor.top - panel.height - 6)
    : below;
  el.cardMenu.style.left = `${left}px`;
  el.cardMenu.style.top = `${top}px`;
  el.cardMenu.querySelector("button")?.focus();
}

async function reclassifyCard(result) {
  try {
    const updated = await postJson(`/api/results/${result.id}/reclassify`, {});
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    Object.assign(result, {
      nsfw: updated.nsfw,
      private: updated.private,
      favorite: updated.favorite,
    });
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(updated.nsfw ? "自动判断为 NSFW" : "自动判断为正常", result.prompt ?? "");
  } catch (error) {
    setStatus("重新判断 NSFW 失败", error.message);
  }
}

async function updateCardFlags(result, patch) {
  try {
    const updated = await postJson(`/api/results/${result.id}/flags`, patch);
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    Object.assign(result, {
      nsfw: updated.nsfw,
      private: updated.private,
      favorite: updated.favorite,
    });
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(
      patch.nsfw === true ? "已标记 NSFW" : patch.nsfw === false ? "已取消 NSFW 标记" : patch.private === true ? "已移入私密空间" : "已移出私密空间",
      result.prompt ?? "",
    );
  } catch (error) {
    setStatus("更新结果标记失败", error.message);
  }
}

async function toggleCardFavorite(result) {
  try {
    const updated = await postJson(`/api/results/${result.id}/favorite`, {
      favorite: result.favorite !== true,
    });
    if (updated === null) {
      throw new Error("生成结果不存在");
    }
    result.favorite = updated.favorite === true;
    updateFavoriteCards(updated);
    document.dispatchEvent(new CustomEvent("result-updated", { detail: updated }));
    setStatus(result.favorite ? "已收藏结果" : "已取消收藏", "");
  } catch (error) {
    setStatus("收藏失败", error.message);
  }
}

async function deleteCardResult(result) {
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

function resultCards(id) {
  return [...el.gallery.querySelectorAll(`.card[data-result-id="${id}"]`)];
}

function updateFavoriteCards(result) {
  for (const card of resultCards(result.id)) {
    const media = card.querySelector(".card-media");
    const current = media.querySelector(".card-favorite");
    if (result.favorite === true && current === null) {
      media.append(createFavorite());
    } else if (result.favorite !== true && current !== null) {
      current.remove();
    }
  }
}

function removeResultCards(id) {
  const cards = resultCards(id);
  if (cards.length === 0) {
    return;
  }
  state.results = Math.max(0, state.results - cards.length);
  total = Math.max(0, total - cards.length);
  for (const card of cards) {
    card.remove();
  }
  updateCount();
}

function addCards(result, prepend) {
  const fragment = document.createDocumentFragment();
  let added = 0;
  for (let index = 0; index < result.images.length; index += 1) {
    const key = cardKey(result, index);
    if (el.gallery.querySelector(`.card[data-key="${key}"]`) !== null) {
      continue;
    }
    fragment.append(createCard(result, index));
    added += 1;
  }
  if (added === 0) {
    return;
  }
  if (prepend) {
    el.gallery.prepend(fragment);
  } else {
    el.gallery.append(fragment);
  }
  state.results += added;
  updateCount();
}

function matchesLibraryQuery(result) {
  if (query !== "") {
    const text = [
      result.prompt,
      result.negativePrompt,
      result.presetLabel,
      result.presetId,
      result.channelLabel,
      result.modeLabel,
      result.id,
    ].join(" ").toLowerCase();
    if (!text.includes(query)) {
      return false;
    }
  }
  if (mediaFilter === "image" && !result.images.some((item) => item.kind !== "video" && !item.mime?.startsWith("video/"))) {
    return false;
  }
  if (mediaFilter === "video" && !result.images.some((item) => item.kind === "video" || item.mime?.startsWith("video/"))) {
    return false;
  }
  return channelFilter === "all" || result.channel === channelFilter;
}

export function addSavedResult(result) {
  if ((result.private === true) !== (scope === "private")) {
    return;
  }
  if (favoriteOnly && result.favorite !== true) {
    return;
  }
  if (!matchesContentFilter(result) || !matchesLibraryQuery(result)) {
    return;
  }
  if (state.view === "library" && sortMode !== "newest") {
    void loadResults(true);
    return;
  }
  total += result.images.length;
  addCards(result, sortMode === "newest");
}

async function loadResults(reset) {
  if (loading) {
    if (reset) {
      reloadQueued = true;
    }
    return;
  }
  loading = true;
  el.resultFavoriteOnly.disabled = true;
  el.libraryRefresh.disabled = true;
  if (reset) {
    offset = 0;
    total = 0;
    el.gallery.innerHTML = "";
    el.gallery.scrollTop = 0;
    state.results = 0;
    setSelectionMode(false);
    updateCount();
    el.emptyState.querySelector(".empty-sub").textContent = "正在读取历史结果";
  }
  try {
    const params = new URLSearchParams({ limit: "60", offset: String(offset), sort: sortMode });
    if (query !== "") {
      params.set("q", query);
    }
    if (favoriteOnly) {
      params.set("favorite", "true");
    }
    if (contentFilter !== "all") {
      params.set("content", contentFilter);
    }
    if (mediaFilter !== "all") {
      params.set("media", mediaFilter);
    }
    if (channelFilter !== "all") {
      params.set("channel", channelFilter);
    }
    if (scope === "private") {
      params.set("scope", "private");
    }
    const payload = await getJson(`/api/results?${params.toString()}`);
    const items = payload.items ?? [];
    for (const result of items) {
      addCards(result, false);
    }
    offset = (Number(payload.offset) || 0) + items.length;
    total = Number(payload.mediaTotal) || 0;
    updateChannelOptions(payload.facets?.channels ?? []);
    updateMediaOptions(payload.facets?.media ?? { all: 0, image: 0, video: 0 });
    el.resultMore.hidden = payload.nextOffset === null || payload.nextOffset === undefined;
    el.resultMore.textContent = `加载更多 · 已显示 ${state.results} / ${total}`;
    updateCount();
    if (state.results === 0) {
      el.emptyState.querySelector(".empty-sub").textContent = emptyMessage();
    }
  } catch (error) {
    setStatus("读取生成结果失败", error.message);
    el.emptyState.querySelector(".empty-sub").textContent = "读取历史结果失败";
  } finally {
    loading = false;
    el.resultFavoriteOnly.disabled = false;
    el.libraryRefresh.disabled = false;
    updateCount();
    if (reloadQueued) {
      reloadQueued = false;
      void loadResults(true);
    }
  }
}

export async function loadMoreResults() {
  await loadResults(false);
}

export async function clearResults() {
  if (state.results === 0) {
    return;
  }
  const label = scope === "private" ? "私密空间" : "公开结果";
  const confirmed = window.confirm(`清空${label}？\n\n图片与参数记录会从磁盘删除，此操作无法撤销。`);
  if (!confirmed) {
    return;
  }
  try {
    const result = await postJson("/api/results/clear", { scope });
    el.gallery.innerHTML = "";
    state.results = 0;
    total = 0;
    offset = 0;
    setSelectionMode(false);
    el.resultMore.hidden = true;
    updateCount();
    closeViewer();
    setStatus("结果已清空", `删除 ${result.removed ?? 0} 条记录`);
  } catch (error) {
    setStatus("清空结果失败", error.message);
  }
}

function applyNsfwMode() {
  for (const card of el.gallery.querySelectorAll(".card")) {
    applyCardPrivacy(card);
  }
}

function setScope(next) {
  scope = next === "private" ? "private" : "public";
  state.resultScope = scope;
  el.stageTitle.textContent = scope === "private" ? "私密空间" : state.view === "library" ? "内容库" : "生成结果";
  el.privateSpace.textContent = scope === "private" ? "退出私密" : "私密空间";
  el.privateSpace.setAttribute("aria-pressed", String(scope === "private"));
  setSelectionMode(false);
  void loadResults(true);
}

function closePrivateModal() {
  el.privateOverlay.hidden = true;
  el.privateForm.reset();
  el.privateError.hidden = true;
  el.privateConfirmField.hidden = true;
}

function openPrivateModal() {
  const setup = !hasPrivatePin();
  el.privateTitle.textContent = setup ? "设置私密空间" : "进入私密空间";
  el.privateHint.textContent = setup
    ? "第一次使用需要设置一个 PIN。PIN 只保存在本浏览器。"
    : "输入 PIN 进入私密空间。离开后会重新锁定。";
  el.privateSubmit.textContent = setup ? "创建并进入" : "解锁";
  el.privateConfirmField.hidden = !setup;
  el.privateError.hidden = true;
  el.privateForm.reset();
  el.privateOverlay.hidden = false;
  el.privatePin.focus();
}

async function submitPrivateForm(event) {
  event.preventDefault();
  const pin = el.privatePin.value;
  const setup = !hasPrivatePin();
  try {
    if (setup) {
      if (pin.length < 4) {
        throw new Error("PIN 至少需要 4 位");
      }
      if (pin !== el.privateConfirm.value) {
        throw new Error("两次输入的 PIN 不一致");
      }
      await setPrivatePin(pin);
    } else if (!(await verifyPrivatePin(pin))) {
      throw new Error("PIN 不正确");
    }
    setPrivateUnlocked(true);
    closePrivateModal();
    setScope("private");
  } catch (error) {
    el.privateError.textContent = error.message;
    el.privateError.hidden = false;
    el.privatePin.select();
  }
}

function togglePrivateSpace() {
  if (scope === "private") {
    setPrivateUnlocked(false);
    setScope("public");
    return;
  }
  if (privateUnlocked()) {
    setScope("private");
    return;
  }
  openPrivateModal();
}

async function runBulk(action, message) {
  if (bulkBusy || selectedIds.size === 0) {
    return;
  }
  bulkBusy = true;
  updateSelectionUi();
  const ids = [...selectedIds];
  try {
    await action(ids);
    setSelectionMode(false);
    await loadResults(true);
    setStatus(message, `${ids.length} 个结果`);
  } catch (error) {
    setStatus("批量操作失败", error.message);
    await loadResults(true);
  } finally {
    bulkBusy = false;
    updateSelectionUi();
  }
}

function bulkFavorite(favorite) {
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/favorite`, { favorite })));
  }, favorite ? "已收藏所选结果" : "已取消收藏所选结果");
}

function bulkPrivate() {
  const target = scope !== "private";
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/flags`, { private: target })));
  }, target ? "已移入私密空间" : "已移出私密空间");
}

function bulkDelete() {
  if (selectedIds.size === 0) {
    return;
  }
  const confirmed = window.confirm(`删除所选 ${selectedIds.size} 个结果？\n\n图片、视频与参数记录会从磁盘删除，此操作无法撤销。`);
  if (!confirmed) {
    return;
  }
  void runBulk(async (ids) => {
    await Promise.all(ids.map((id) => postJson(`/api/results/${id}/delete`, {})));
  }, "已删除所选结果");
}

export function startGallery() {
  document.addEventListener("result-updated", (event) => {
    const result = event.detail;
    if (result === null || typeof result !== "object") {
      return;
    }
    updateFavoriteCards(result);
    updateResultFlags(result);
    if ((result.private === true) !== (scope === "private")) {
      removeResultCards(result.id);
      updateCount();
      return;
    }
    if (favoriteOnly && result.favorite !== true) {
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
      query = el.librarySearch.value.trim();
      void loadResults(true);
    }, 220);
  });
  el.librarySort.addEventListener("change", () => {
    sortMode = el.librarySort.value;
    void loadResults(true);
  });
  el.libraryMedia.addEventListener("change", () => {
    mediaFilter = el.libraryMedia.value;
    void loadResults(true);
  });
  el.libraryChannel.addEventListener("change", () => {
    channelFilter = el.libraryChannel.value;
    void loadResults(true);
  });
  el.libraryRefresh.addEventListener("click", () => {
    void loadResults(true);
  });
  el.librarySelect.addEventListener("click", () => {
    setSelectionMode(!selectionMode);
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
  document.addEventListener("view-change", (event) => {
    if (event.detail === "library") {
      void loadResults(true);
    }
  });
  el.resultFavoriteOnly.addEventListener("click", () => {
    if (loading) {
      return;
    }
    favoriteOnly = !favoriteOnly;
    el.resultFavoriteOnly.setAttribute("aria-pressed", String(favoriteOnly));
    void loadResults(true);
  });
  el.resultContentFilter.addEventListener("click", (event) => {
    const button = event.target.closest("[data-content]");
    if (button === null || loading || button.dataset.content === contentFilter) {
      return;
    }
    contentFilter = button.dataset.content;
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
    if (selectionMode && el.privateOverlay.hidden) {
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
  el.privateSpace.addEventListener("click", togglePrivateSpace);
  el.privateForm.addEventListener("submit", (event) => {
    void submitPrivateForm(event);
  });
  el.privateCancel.addEventListener("click", closePrivateModal);
  el.privateClose.addEventListener("click", closePrivateModal);
  el.privateOverlay.addEventListener("click", (event) => {
    if (event.target === el.privateOverlay) {
      closePrivateModal();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.privateOverlay.hidden) {
      closePrivateModal();
    }
  });
  updateSelectionUi();
  void loadResults(true);
}
