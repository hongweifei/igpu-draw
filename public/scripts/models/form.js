// 模型管理器的表单字段构建器：输入、数值、下拉、复选与模型文件选择。

import { getJson } from "../core/api.js";
import { create } from "../core/ui.js";
import { modelState } from "./state.js";

export function inputField(label, name, {
  type = "text",
  value = "",
  placeholder = "",
  required = false,
  min = null,
  step = null,
  wide = false,
} = {}) {
  const field = create("label", wide ? "field wide" : "field");
  field.append(create("span", "field-label", label));
  const input = create("input");
  input.type = type;
  input.name = name;
  input.value = value;
  input.placeholder = placeholder;
  input.required = required;
  if (min !== null) {
    input.min = String(min);
  }
  if (step !== null) {
    input.step = String(step);
  }
  field.append(input);
  return field;
}

export function numericField(label, name, value, options) {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const input = create("input");
  input.type = "number";
  input.name = name;
  input.value = String(value);
  input.min = String(options.min);
  input.max = String(options.max);
  input.step = String(options.step);
  field.append(input);
  if (typeof options.hint === "string" && options.hint !== "") {
    field.append(create("span", "hint", options.hint));
  }
  return field;
}

export function selectorField(label, name, value, values, options = {}) {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const select = create("select");
  select.name = name;
  const fallback = create("option", "", options.emptyLabel ?? "默认");
  fallback.value = "";
  select.append(fallback);
  for (const item of values) {
    const option = create("option", "", item);
    option.value = item;
    select.append(option);
  }
  select.value = values.includes(value) ? value : "";
  select.disabled = options.disabled === true;
  if (options.disabled === true) {
    select.title = "当前模型不支持调整此项";
  }
  field.append(select);
  return field;
}


export function modelFileOptions(rootId, category, stripCategory = false) {
  return { remote: { rootId, category, stripCategory } };
}

const CATEGORY_ALIASES = {
  diffusion_models: ["diffusion_models", "unet"],
  text_encoders: ["text_encoders", "clip"],
  upscale_models: ["upscale_models", "upscalers"],
};

async function fetchModelFileOptions(rootId, category, { q = "", limit = 50, stripCategory = false } = {}) {

  const categories = CATEGORY_ALIASES[category] ?? [category];
  const payloads = await Promise.all(categories.map((name) => {
    const query = new URLSearchParams({
      root: rootId,
      category: name,
      q,
      limit: String(limit),
      usage: "0",
    });
    return getJson(`/api/models/files?${query.toString()}`);
  }));
  const found = new Map();
  for (const payload of payloads) {
    for (const item of payload.items ?? []) {
      found.set(item.path, item);
    }
  }
  return [...found.values()].slice(0, limit).map((item) => {
    const prefix = `${item.path.split("/")[0]}/`;
    const value = stripCategory && item.path.startsWith(prefix)
      ? item.path.slice(prefix.length)
      : item.path;
    return { value, label: item.path };
  });
}

export function fileField(label, name, value, options, placeholder = "") {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const listId = `custom-file-${++modelState.customFieldSeq}`;
  const input = create("input");
  input.type = "text";
  input.name = name;
  input.value = value ?? "";
  input.placeholder = placeholder;
  input.setAttribute("list", listId);
  const list = create("datalist");
  list.id = listId;
  const fill = (values) => {
    list.replaceChildren();
    for (const option of values) {
      const node = create("option");
      node.value = option.value;
      node.label = option.label ?? option.value;
      list.append(node);
    }
  };
  if (Array.isArray(options)) {
    fill(options);
  } else {
    const remote = options.remote;
    let timer = null;
    let ticket = 0;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const current = ++ticket;
        try {
          const values = await fetchModelFileOptions(remote.rootId, remote.category, {
            q: input.value.trim(),
            limit: 50,
            stripCategory: remote.stripCategory,
          });
          if (current === ticket) {
            fill(values);
          }
        } catch {
          // 搜索失败时保留输入值，用户可以继续手写路径。
        }
      }, 200);
    };
    input.addEventListener("input", refresh);
    input.addEventListener("focus", refresh);
  }
  field.append(input, list);
  return field;
}

export function customSelect(label, name, value, options) {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const select = create("select");
  select.name = name;
  for (const [optionValue, optionLabel] of options) {
    const option = create("option", "", optionLabel);
    option.value = optionValue;
    select.append(option);
  }
  select.value = value;
  field.append(select);
  return field;
}

export function customCheckbox(label, name, checked) {
  const field = create("label", "field checkbox-field");
  field.append(create("span", "field-label", label));
  const input = create("input");
  input.type = "checkbox";
  input.name = name;
  input.checked = checked === true;
  field.append(input);
  return field;
}

export function textField(label, name, value, placeholder = "") {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const input = create("input");
  input.type = "text";
  input.name = name;
  input.value = value ?? "";
  input.placeholder = placeholder;
  field.append(input);
  return field;
}

export function textareaField(label, name, value, placeholder = "") {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const input = create("textarea");
  input.name = name;
  input.rows = 4;
  input.value = value ?? "";
  input.placeholder = placeholder;
  field.append(input);
  return field;
}
