// 参考图网格、卡片菜单与拖拽交互。
import { el, setStatus } from "../../core/dom.js";
import { formatBytes } from "../../core/format.js";
import { state } from "../../core/store.js";
import { create } from "../../core/ui.js";
import { syncChannel } from "../catalog/sync.js";
import { moveReference, promoteReference, removeReference } from "./collection.js";

let draggedReferenceIndex = null;

let referenceMenuButton = null;

function updateReference(action) {
  if (!action()) {
    return;
  }
  renderReferences();
  void syncChannel();
}

function closeReferenceMenu() {
  if (el.referenceMenu.hidden) {
    return;
  }
  el.referenceMenu.hidden = true;
  el.referenceMenu.replaceChildren();
  if (referenceMenuButton !== null) {
    referenceMenuButton.setAttribute("aria-expanded", "false");
  }
  referenceMenuButton = null;
}

function referenceMenuItem(label, action, disabled = false, danger = false) {
  const button = create(
    "button",
    danger ? "card-menu-item danger-text" : "card-menu-item",
    label,
  );
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.disabled = disabled;
  button.addEventListener("click", () => {
    closeReferenceMenu();
    action();
  });
  el.referenceMenu.append(button);
}

function openReferenceMenu(button, index) {
  if (referenceMenuButton === button && !el.referenceMenu.hidden) {
    closeReferenceMenu();
    return;
  }
  closeReferenceMenu();
  referenceMenuButton = button;
  button.setAttribute("aria-expanded", "true");
  el.referenceMenu.replaceChildren();
  referenceMenuItem("移到最前", () => updateReference(() => promoteReference(index)), index === 0);
  referenceMenuItem("左移", () => updateReference(() => moveReference(index, index - 1)), index === 0);
  referenceMenuItem("右移", () => updateReference(() => moveReference(index, index + 1)), index >= state.references.length - 1);
  const divider = create("div", "card-menu-divider");
  divider.setAttribute("role", "separator");
  el.referenceMenu.append(divider);
  referenceMenuItem("移除", () => updateReference(() => removeReference(index)), false, true);
  el.referenceMenu.hidden = false;

  const anchor = button.getBoundingClientRect();
  const panel = el.referenceMenu.getBoundingClientRect();
  const left = Math.min(
    window.innerWidth - panel.width - 8,
    Math.max(8, anchor.right - panel.width),
  );
  const below = anchor.bottom + 6;
  const top = below + panel.height > window.innerHeight - 8
    ? Math.max(8, anchor.top - panel.height - 6)
    : below;
  el.referenceMenu.style.left = `${left}px`;
  el.referenceMenu.style.top = `${top}px`;
  el.referenceMenu.querySelector("button:not([disabled])")?.focus({ preventScroll: true });
}

export function renderReferences() {
  el.referenceGrid.innerHTML = "";
  state.references.forEach((item, index) => {
    const card = document.createElement("div");
    card.className = index === 0 ? "reference-card primary" : "reference-card";
    card.draggable = true;
    card.title = item.bytes > 0 ? formatBytes(item.bytes) : "";

    card.addEventListener("dragstart", (event) => {
      draggedReferenceIndex = index;
      card.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(index));
    });
    card.addEventListener("dragend", () => {
      draggedReferenceIndex = null;
      card.classList.remove("dragging");
      for (const other of el.referenceGrid.querySelectorAll(".reference-card")) {
        other.classList.remove("drop-target");
      }
    });
    card.addEventListener("dragover", (event) => {
      if (draggedReferenceIndex === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      card.classList.add("drop-target");
    });
    card.addEventListener("dragleave", () => {
      card.classList.remove("drop-target");
    });
    card.addEventListener("drop", (event) => {
      if (draggedReferenceIndex === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const from = draggedReferenceIndex;
      draggedReferenceIndex = null;
      card.classList.remove("drop-target");
      updateReference(() => moveReference(from, index));
    });

    const image = document.createElement("img");
    image.src = item.url;
    image.alt = `参考图 ${index + 1}`;
    image.draggable = false;
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-label", `参考图 ${index + 1}，点击设为主图`);
    image.addEventListener("click", () => updateReference(() => promoteReference(index)));
    image.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        updateReference(() => promoteReference(index));
      }
    });
    image.addEventListener("load", () => {
      item.width = image.naturalWidth;
      item.height = image.naturalHeight;
      const dimensions = item.width > 0 && item.height > 0 ? `${item.width} × ${item.height}` : "";
      const bytes = formatBytes(item.bytes);
      card.title = [dimensions, bytes, "点击设为主图；拖动可排序"].filter(Boolean).join(" · ");
      image.title = dimensions;
    });
    image.title = "点击设为主图";
    image.addEventListener("error", () => {
      const currentIndex = state.references.indexOf(item);
      setStatus("参考图无法读取", "请更换 PNG、JPEG 或 WebP 图片");
      if (currentIndex >= 0) {
        updateReference(() => removeReference(currentIndex));
      }
    });

    const badge = document.createElement("span");
    badge.className = "reference-index";
    badge.textContent = index === 0 ? "主图" : String(index + 1);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "reference-remove";
    remove.textContent = "×";
    remove.title = "移除这张";
    remove.addEventListener("click", () => updateReference(() => removeReference(index)));

    const menu = document.createElement("button");
    menu.type = "button";
    menu.className = "reference-menu-button";
    menu.textContent = "⇅";
    menu.title = "调整顺序";
    menu.setAttribute("aria-label", `参考图 ${index + 1} 排序菜单`);
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-expanded", "false");
    menu.addEventListener("click", (event) => {
      event.stopPropagation();
      openReferenceMenu(menu, index);
    });

    card.append(image, badge, remove, menu);
    el.referenceGrid.append(card);
  });
}

document.addEventListener("pointerdown", (event) => {
  if (el.referenceMenu.hidden) {
    return;
  }
  if (
    event.target.closest("#referenceMenu") !== null
    || event.target.closest(".reference-menu-button") !== null
  ) {
    return;
  }
  closeReferenceMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el.referenceMenu.hidden) {
    closeReferenceMenu();
  }
});
document.addEventListener("scroll", closeReferenceMenu, true);
window.addEventListener("resize", closeReferenceMenu);
document.addEventListener("view-change", closeReferenceMenu);
document.addEventListener("inspector-drawer-open", closeReferenceMenu);
document.addEventListener("inspector-tab-change", closeReferenceMenu);
