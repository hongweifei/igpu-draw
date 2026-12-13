// 助手输入区的紧凑选择器：按钮加向上展开的面板，替代原生 select 下拉。
//
// 选项按 group 分组；面板向上展开，打开时聚焦当前项，支持方向键、回车与 Esc。

import { create } from "../core/ui.js";

function optionLabel(options, value, emptyLabel) {
  return options.find((option) => option.value === value)?.label ?? emptyLabel;
}

export function createPicker({ root, trigger, value, panel, emptyLabel, onChange }) {
  let options = [];
  let selected = "";

  const close = () => {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };

  const open = () => {
    if (options.length === 0) {
      return;
    }
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    const current = panel.querySelector(".ai-draw-select-item.selected");
    (current ?? panel.querySelector(".ai-draw-select-item")).focus();
  };

  const select = (next) => {
    selected = next;
    close();
    render();
    onChange(next);
  };

  const renderItems = () => {
    panel.replaceChildren();
    const groups = new Map();
    for (const option of options) {
      const group = option.group ?? "";
      if (!groups.has(group)) {
        groups.set(group, []);
      }
      groups.get(group).push(option);
    }
    for (const [group, items] of groups) {
      const section = create("div", "ai-draw-select-group");
      if (group !== "") {
        section.append(create("span", "ai-draw-select-group-head", group));
      }
      for (const option of items) {
        const item = create("button", "ai-draw-select-item");
        item.type = "button";
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(option.value === selected));
        item.dataset.value = option.value;
        item.classList.toggle("selected", option.value === selected);
        const copy = create("span", "ai-draw-select-copy");
        copy.append(create("span", "ai-draw-select-item-label", option.label));
        if (typeof option.meta === "string" && option.meta !== "") {
          copy.append(create("span", "ai-draw-select-item-meta", option.meta));
        }
        item.append(copy, create("span", "ai-draw-select-check", "✓"));
        section.append(item);
      }
      panel.append(section);
    }
  };

  const render = () => {
    renderItems();
    value.textContent = optionLabel(options, selected, emptyLabel);
    value.classList.toggle("is-placeholder", selected === "");
    trigger.disabled = options.length === 0;
  };

  trigger.addEventListener("click", () => {
    if (panel.hidden) {
      open();
    } else {
      close();
    }
  });

  trigger.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open();
    }
  });

  panel.addEventListener("click", (event) => {
    const item = event.target.closest(".ai-draw-select-item");
    if (item === null) {
      return;
    }
    select(item.dataset.value);
    trigger.focus();
  });

  panel.addEventListener("keydown", (event) => {
    const items = [...panel.querySelectorAll(".ai-draw-select-item")];
    const index = items.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (index + step + items.length) % items.length;
      items[next].focus();
    } else if (event.key === "Escape") {
      close();
      trigger.focus();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (!panel.hidden && !root.contains(event.target)) {
      close();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      close();
      trigger.focus();
    }
  });

  render();

  return {
    setOptions(next, current) {
      options = next;
      selected = options.some((option) => option.value === current) ? current : "";
      if (options.length === 0) {
        close();
      }
      render();
    },
    setValue(next) {
      if (options.some((option) => option.value === next)) {
        selected = next;
        render();
      }
    },
    close,
  };
}
