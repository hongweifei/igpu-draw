// 结果卡片：样式、隐私遮罩、选择状态、卡片菜单与增删。

import { postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { formatSeconds } from "../core/format.js";
import { state } from "../core/store.js";
import { create } from "../core/ui.js";
import { channelLabel } from "../generation/catalog/channels.js";
import {
  copyResultPrompt,
  deleteResult,
  downloadResultImage,
  replayResult,
  setResultFlags,
  toggleResultFavorite,
  useResultAsReference,
} from "./actions.js";
import { cardKey, gallery, toggleSelection, updateCount } from "./gallery-state.js";
import { isNsfwHidden, revealNsfw } from "./privacy.js";
import { closeViewer, openViewer } from "./viewer.js";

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

export function updateResultFlags(result) {
  for (const card of resultCards(result.id)) {
    card._result = result;
    applyCardPrivacy(card, result);
  }
}

export function applyNsfwMode() {
  for (const card of el.gallery.querySelectorAll(".card")) {
    applyCardPrivacy(card);
  }
}

export function resultCards(id) {
  return [...el.gallery.querySelectorAll(`.card[data-result-id="${id}"]`)];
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
  const select = create("button", "card-select", gallery.selectedIds.has(result.id) ? "✓" : "");
  select.type = "button";
  select.setAttribute("aria-label", "选择此结果");
  select.setAttribute("aria-pressed", String(gallery.selectedIds.has(result.id)));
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
    if (gallery.selectionMode) {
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
    create("span", "", `${result.width}×${result.height} · 总用时 ${formatSeconds(result.durationMs)}`),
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
  card.classList.toggle("selected", gallery.selectedIds.has(result.id));
  card.append(media, info, prompt);
  applyCardPrivacy(card, result);
  return card;
}

let menuButton = null;

export function closeCardMenu() {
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
    void setResultFlags(result, { nsfw: result.nsfw !== true });
  });
  menuItem("重新判断 NSFW", () => {
    void reclassifyCard(result);
  });
  menuItem(result.private === true ? "移出私密空间" : "移入私密空间", () => {
    void setResultFlags(result, { private: result.private !== true });
  });
  menuItem(result.favorite === true ? "取消收藏" : "收藏", () => {
    void toggleResultFavorite(result);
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

async function deleteCardResult(result) {
  if (await deleteResult(result)) {
    closeViewer();
  }
}

export function updateFavoriteCards(result) {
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

export function removeResultCards(id) {
  const cards = resultCards(id);
  if (cards.length === 0) {
    return;
  }
  state.results = Math.max(0, state.results - cards.length);
  gallery.total = Math.max(0, gallery.total - cards.length);
  for (const card of cards) {
    card.remove();
  }
  updateCount();
}

export function addCards(result, prepend) {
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
