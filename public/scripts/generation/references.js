// 多参考图：添加、排序、移除，以及供请求使用的 base64 列表。
//
// 参考图变化会改变通道可用性与蒙版归属：第一张图是图生图底图，
// 它被移除或替换时，已经画好的蒙版随之失效。

import { syncChannel } from "./catalog.js";
import { writeSettings } from "../core/settings.js";
import { blobToBase64, el } from "../core/dom.js";
import { resetMask } from "./mask.js";
import { state } from "../core/store.js";

export function addReferences(files) {
  let added = false;
  for (const file of files) {
    if (!file.type.startsWith("image/")) {
      continue;
    }
    state.references.push({ blob: file, url: URL.createObjectURL(file) });
    added = true;
  }
  if (!added) {
    return;
  }
  if (state.mode === "generations") {
    state.mode = "edits";
    writeSettings();
  }
  renderReferences();
  void syncChannel();
}

export function clearReferences() {
  if (state.references.length === 0) {
    return;
  }
  for (const item of state.references) {
    URL.revokeObjectURL(item.url);
  }
  state.references = [];
  resetMask();
  renderReferences();
  void syncChannel();
}

function removeReference(index) {
  const [removed] = state.references.splice(index, 1);
  if (removed === undefined) {
    return;
  }
  URL.revokeObjectURL(removed.url);
  if (index === 0) {
    resetMask();
  }
  renderReferences();
  void syncChannel();
}

// 把某张参考图提到第一位，第一张是图生图的底图。
function promoteReference(index) {
  if (index <= 0 || index >= state.references.length) {
    return;
  }
  const [item] = state.references.splice(index, 1);
  state.references.unshift(item);
  resetMask();
  renderReferences();
  void syncChannel();
}

export function renderReferences() {
  el.referenceGrid.innerHTML = "";
  state.references.forEach((item, index) => {
    const card = document.createElement("div");
    card.className = index === 0 ? "reference-card primary" : "reference-card";

    const image = document.createElement("img");
    image.src = item.url;
    image.alt = `参考图 ${index + 1}`;
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-label", `参考图 ${index + 1}，点击设为主图`);
    image.addEventListener("click", () => promoteReference(index));
    image.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        promoteReference(index);
      }
    });
    image.title = "点击设为主图";

    const badge = document.createElement("span");
    badge.className = "reference-index";
    badge.textContent = String(index + 1);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "reference-remove";
    remove.textContent = "×";
    remove.title = "移除这张";
    remove.addEventListener("click", () => removeReference(index));

    card.append(image, badge, remove);
    el.referenceGrid.append(card);
  });
}

// 请求用的 base64 列表。
export async function referenceBase64List() {
  const encoded = [];
  for (const item of state.references) {
    encoded.push(await blobToBase64(item.blob));
  }
  return encoded;
}