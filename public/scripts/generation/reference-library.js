// 内容库图片选择器：供参考图与助手附件共用。
//
// 只展示图片结果；选择数量由调用方限制。确认后读取结果原图，再交给
// 参考图处理或助手附件处理，不在这里直接写入业务状态。

import { getJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { create } from "../core/ui.js";
import { addReferences } from "./references.js";
import { currentPreset, state } from "../core/store.js";
import { isNsfwHidden, revealNsfw } from "../results/privacy.js";

const PAGE_SIZE = 24;

let entries = [];
let selected = new Map();
let nextOffset = null;
let loading = false;
let query = "";
let requestTicket = 0;
let searchTimer = null;
let bound = false;
let active = null;

function keyFor(result, image) {
  return `${result.id}:${image.index}`;
}

function imageExtension(mime) {
  if (mime === "image/jpeg") {
    return "jpg";
  }
  if (mime === "image/webp") {
    return "webp";
  }
  return "png";
}

function updateSelection() {
  if (active === null) {
    return;
  }
  const count = selected.size;
  el.referenceLibraryCount.textContent = count === 0
    ? `最多还可选 ${active.limit} 张`
    : `已选 ${count} / ${active.limit} 张`;
  el.referenceLibraryConfirm.disabled = count === 0 || loading;
}

function selectableImages(result) {
  return (result.images ?? [])
    .filter((image) => image.kind !== "video" && !image.mime?.startsWith("video/") && typeof image.url === "string")
    .map((image) => ({ result, image, key: keyFor(result, image) }));
}

function buildTile(entry) {
  const selectedNow = selected.has(entry.key);
  const tile = create("button", "reference-library-item");
  tile.type = "button";
  tile.dataset.key = entry.key;
  tile.title = entry.result.prompt || "生成结果图片";
  tile.classList.toggle("selected", selectedNow);
  tile.setAttribute("aria-pressed", String(selectedNow));

  const image = document.createElement("img");
  image.src = entry.image.url;
  image.alt = entry.result.prompt || "内容库图片";
  image.loading = "lazy";
  image.decoding = "async";

  const check = create("span", "reference-library-check", "✓");
  check.setAttribute("aria-hidden", "true");

  const nsfwHidden = isNsfwHidden(entry.result);
  if (nsfwHidden) {
    tile.title = "NSFW 内容，点击显示";
    image.alt = "NSFW 内容";
  }
  tile.classList.toggle("is-nsfw", nsfwHidden);
  const nsfwCover = nsfwHidden ? create("span", "reference-library-nsfw", "NSFW · 点击显示") : null;

  const caption = create("span", "reference-library-caption");
  const prompt = String(entry.result.prompt ?? "").trim();
  const promptText = create(
    "span",
    "reference-library-prompt",
    nsfwHidden ? "NSFW 内容，点击显示" : prompt === "" ? entry.result.presetLabel ?? "生成结果" : prompt,
  );
  const meta = create("span", "reference-library-meta");
  const dimensions = Number(entry.image.width) > 0 && Number(entry.image.height) > 0
    ? `${entry.image.width} × ${entry.image.height}`
    : "";
  meta.textContent = [dimensions, entry.result.presetLabel ?? ""].filter((item) => item !== "").join(" · ");
  caption.append(promptText, meta);

  tile.append(image, check, caption);
  if (nsfwCover !== null) {
    tile.append(nsfwCover);
  }
  tile.addEventListener("click", () => {
    if (isNsfwHidden(entry.result)) {
      revealNsfw(entry.result.id);
      render();
      return;
    }
    if (active === null) {
      return;
    }
    if (selected.has(entry.key)) {
      selected.delete(entry.key);
    } else {
      if (selected.size >= active.limit) {
        el.referenceLibraryStatus.textContent = `当前最多还能选择 ${active.limit} 张图片`;
        return;
      }
      selected.set(entry.key, entry);
    }
    tile.classList.toggle("selected", selected.has(entry.key));
    tile.setAttribute("aria-pressed", String(selected.has(entry.key)));
    updateSelection();
  });
  return tile;
}

function render() {
  el.referenceLibraryGrid.replaceChildren(...entries.map(buildTile));
  el.referenceLibraryMore.hidden = nextOffset === null;
  el.referenceLibraryMore.disabled = loading;
  if (entries.length === 0) {
    el.referenceLibraryGrid.append(create("p", "hint reference-library-empty", "没有可用的图片结果。"));
  }
  updateSelection();
}

async function load(reset) {
  if (loading && !reset) {
    return;
  }
  const ticket = reset ? ++requestTicket : requestTicket;
  if (reset) {
    entries = [];
    selected.clear();
    nextOffset = null;
    el.referenceLibraryGrid.replaceChildren();
    el.referenceLibraryMore.hidden = true;
  }
  if (!reset && nextOffset === null) {
    return;
  }
  const offset = reset ? 0 : nextOffset;
  loading = true;
  el.referenceLibraryMore.disabled = true;
  el.referenceLibraryStatus.textContent = "正在读取内容库…";
  updateSelection();
  try {
    const params = new URLSearchParams({
      media: "image",
      content: "all",
      scope: "public",
      sort: "newest",
      limit: String(PAGE_SIZE),
      offset: String(offset),
      q: query,
    });
    const payload = await getJson(`/api/results?${params.toString()}`);
    if (ticket !== requestTicket) {
      return;
    }
    for (const result of payload.items ?? []) {
      entries.push(...selectableImages(result));
    }
    nextOffset = Number.isInteger(payload.nextOffset) ? payload.nextOffset : null;
    el.referenceLibraryStatus.textContent = entries.length === 0
      ? "内容库还没有图片结果"
      : `已读取 ${entries.length} 张图片`;
    render();
  } catch (error) {
    if (ticket === requestTicket) {
      el.referenceLibraryStatus.textContent = `读取内容库失败：${error.message}`;
    }
  } finally {
    if (ticket === requestTicket) {
      loading = false;
      el.referenceLibraryMore.disabled = false;
      updateSelection();
    }
  }
}

function focusAfterClose() {
  const target = active?.returnFocus ?? el.referenceLibraryOpen;
  active = null;
  el.referenceLibraryOverlay.hidden = true;
  target?.focus();
}

export function closeReferenceLibrary() {
  if (el.referenceLibraryOverlay.hidden) {
    return;
  }
  focusAfterClose();
}

export function openContentLibraryPicker({
  title = "从内容库选择",
  hint = "选择图片；支持多选，数量由当前操作限制。",
  limit,
  confirmLabel = "加入",
  returnFocus = null,
  onPick,
}) {
  if (!Number.isInteger(limit) || limit <= 0) {
    setStatus("没有可添加的图片", "当前操作已达到数量上限");
    return false;
  }
  bind();
  active = { limit, onPick, returnFocus };
  el.referenceLibraryTitle.textContent = title;
  el.referenceLibraryHint.textContent = hint;
  el.referenceLibraryConfirm.textContent = confirmLabel;
  query = "";
  selected.clear();
  entries = [];
  nextOffset = null;
  el.referenceLibrarySearch.value = "";
  el.referenceLibraryGrid.replaceChildren();
  el.referenceLibraryStatus.textContent = "正在读取内容库…";
  updateSelection();
  el.referenceLibraryOverlay.hidden = false;
  if (!window.matchMedia("(pointer: coarse)").matches) {
    el.referenceLibrarySearch.focus();
  }
  void load(true);
  return true;
}

function remainingReferenceLimit() {
  const preset = currentPreset();
  return Math.max(0, (preset?.referenceLimit ?? 0) - state.references.length);
}

export function openReferenceLibrary() {
  const preset = currentPreset();
  if (preset === null) {
    setStatus("还没有选择模型", "先选择支持参考图的模型");
    return;
  }
  if ((preset.referenceLimit ?? 0) === 0) {
    setStatus("当前模型不支持参考图", preset.label);
    return;
  }
  const limit = remainingReferenceLimit();
  if (limit === 0) {
    setStatus("参考图数量已满", `当前模型最多接收 ${preset.referenceLimit} 张参考图`);
    return;
  }
  openContentLibraryPicker({
    title: "从内容库选择参考图",
    hint: "选择图片作为参考图；支持多选，数量受当前模型限制。",
    limit,
    confirmLabel: "加入参考图",
    returnFocus: el.referenceLibraryOpen,
    onPick: async (files) => {
      const before = state.references.length;
      addReferences(files);
      const added = state.references.length - before;
      if (added === 0) {
        return false;
      }
      setStatus(`已从内容库加入 ${added} 张参考图`, `${state.references.length} 张参考图`);
      return true;
    },
  });
}

async function addSelected() {
  if (active === null || selected.size === 0) {
    return;
  }
  el.referenceLibraryConfirm.disabled = true;
  el.referenceLibraryStatus.textContent = "正在读取所选图片…";
  try {
    const files = [];
    for (const entry of selected.values()) {
      const response = await fetch(entry.image.url);
      if (!response.ok) {
        throw new Error(`读取图片失败（${response.status}）`);
      }
      const blob = await response.blob();
      const mime = blob.type.startsWith("image/") ? blob.type : entry.image.mime || "image/png";
      const extension = imageExtension(mime);
      files.push(new File([blob], `library-${entry.result.id}-${entry.image.index}.${extension}`, { type: mime }));
    }
    const accepted = active === null ? false : await active.onPick(files);
    if (accepted === false) {
      el.referenceLibraryStatus.textContent = "所选图片没有加入";
      el.referenceLibraryConfirm.disabled = false;
      return;
    }
    focusAfterClose();
  } catch (error) {
    el.referenceLibraryStatus.textContent = `加入失败：${error.message}`;
    el.referenceLibraryConfirm.disabled = false;
  }
}

function bind() {
  if (bound) {
    return;
  }
  bound = true;
  el.referenceLibraryOpen.addEventListener("click", openReferenceLibrary);
  el.referenceLibraryClose.addEventListener("click", closeReferenceLibrary);
  el.referenceLibraryCancel.addEventListener("click", closeReferenceLibrary);
  el.referenceLibraryConfirm.addEventListener("click", addSelected);
  el.referenceLibraryMore.addEventListener("click", () => {
    void load(false);
  });
  el.referenceLibraryOverlay.addEventListener("click", (event) => {
    if (event.target === el.referenceLibraryOverlay) {
      closeReferenceLibrary();
    }
  });
  el.referenceLibrarySearch.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = el.referenceLibrarySearch.value.trim();
      void load(true);
    }, 250);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.referenceLibraryOverlay.hidden) {
      closeReferenceLibrary();
    }
  });
}

bind();
