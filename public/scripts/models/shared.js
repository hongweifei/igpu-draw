// 模型管理器共享的格式化、摘要与表单字段。

import { getJson } from "../core/api.js";
import { el } from "../core/dom.js";
import { create } from "../core/ui.js";
import { modelState } from "./state.js";

export { formatBytes } from "../core/format.js";

export function componentTextWorkflow(latentType) {
  if (latentType === "EmptyFlux2LatentImage") {
    return "component-flux2-text-to-image.json";
  }
  if (latentType === "EmptyLatentImage") {
    return "component-latent-text-to-image.json";
  }
  if (latentType === "EmptySD3LatentImage") {
    return "component-sd3-text-to-image.json";
  }
  return "";
}

export function hideModelManager() {
  document.dispatchEvent(new CustomEvent("model-manager-close"));
}

export function roots() {
  return modelState.baseView?.roots ?? [];
}

// 服务端上报的平台；模型清单尚未读取时返回 null，界面使用中立的路径示例。
export function platform() {
  return modelState.baseView?.platform ?? modelState.platform ?? null;
}

export function platformName() {
  const current = platform();
  if (current === "win32") {
    return "Windows";
  }
  if (current === "darwin") {
    return "macOS";
  }
  if (current === "linux") {
    return "Linux";
  }
  return modelState.baseView?.platformLabel ?? "当前系统";
}

// 本机路径输入框的示例：Windows 用盘符，Linux/macOS 用家目录绝对路径。
export function localPathPlaceholder(fileName) {
  const current = platform();
  if (current === "win32") {
    return `D:\\models\\${fileName}`;
  }
  if (current === "darwin") {
    return `/Users/user/models/${fileName}`;
  }
  if (current === "linux") {
    return `/home/user/models/${fileName}`;
  }
  return `/home/user/models/${fileName}（或 D:\\models\\${fileName}）`;
}

export function localPathHint() {
  return platform() === "win32"
    ? "本机路径必须是绝对路径，例如 D:\\models\\model.safetensors。"
    : "本机路径必须是绝对路径，例如 /home/user/models/model.safetensors。";
}

// 模型是选择单位，预设是模型下的一种运行方式。
export function groupModels(presets) {
  const groups = new Map();
  for (const preset of presets) {
    const id = preset.modelId ?? preset.family ?? preset.id;
    const label = preset.modelLabel ?? preset.family ?? preset.label;
    let group = groups.get(id);
    if (group === undefined) {
      group = { id, label, variants: [] };
      groups.set(id, group);
    }
    group.variants.push(preset);
  }
  return [...groups.values()];
}

// 预设名去掉模型系列前缀，得到简短运行方式名。
export function variantLabel(preset) {
  if (typeof preset.variant === "string" && preset.variant !== "") {
    return preset.variant;
  }
  const model = preset.modelLabel ?? preset.family ?? "";
  if (model !== "" && preset.label !== model && preset.label.startsWith(model)) {
    const rest = preset.label.slice(model.length).trim();
    const channel = preset.channelLabel ?? "";
    const withoutChannel = channel === ""
      ? rest
      : rest.replace(`（${channel}）`, "").replace(`(${channel})`, "").trim();
    if (withoutChannel === "") {
      return model;
    }
    const wrapped = /^[（(]([^（）()]+)[）)]$/.exec(withoutChannel);
    if (wrapped !== null) {
      return wrapped[1].trim();
    }
    const stripped = withoutChannel.replace(/^[·:：\-\s]+/, "").trim();
    if (stripped !== "") {
      return stripped;
    }
  }
  return preset.label;
}


export function openModelEditor(title, hint, content) {
  el.modelEditorTitle.textContent = title;
  el.modelEditorHint.textContent = hint;
  el.modelEditorHint.hidden = hint === "";
  el.modelEditorBody.innerHTML = "";
  el.modelEditorBody.append(content);
  el.modelEditorOverlay.hidden = false;
}

export function closeModelEditor() {
  el.modelEditorOverlay.hidden = true;
  el.modelEditorBody.innerHTML = "";
}

export function statusText(text) {
  el.modelStatus.textContent = text;
}

export function fileNameFromAddress(value) {
  const text = String(value ?? "").trim();
  if (text === "") {
    return "";
  }
  try {
    const url = new URL(text);
    return decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "");
  } catch {
    return text.replace(/\\/g, "/").split("/").filter(Boolean).pop() ?? "";
  }
}

export function inferRepositoryRelative(value) {
  const clean = String(value ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const match = /(?:^|\/)(diffusion_models|text_encoders|vae|checkpoints|upscale_models|controlnet)\/(.+)$/i.exec(clean);
  if (match !== null) {
    return `${match[1].toLowerCase()}/${match[2]}`;
  }
  const name = fileNameFromAddress(clean);
  return name === "" ? "" : `diffusion_models/${name}`;
}

export function pathFromAddress(value) {
  const text = String(value ?? "").trim();
  if (text === "") {
    return "";
  }
  let pathname = text;
  try {
    pathname = new URL(text).pathname;
  } catch {
    pathname = text.replace(/\\/g, "/");
  }
  const match = /(?:^|\/)(diffusion_models|text_encoders|vae|checkpoints|upscale_models|controlnet)\/([^/?#]+)$/i.exec(
    pathname,
  );
  if (match !== null) {
    return `${match[1].toLowerCase()}/${match[2]}`;
  }
  const name = fileNameFromAddress(pathname);
  return name === "" ? "" : `diffusion_models/${name}`;
}

export const MODEL_CATEGORIES = [
  ["diffusion_models", "扩散模型"],
  ["text_encoders", "文本编码器"],
  ["vae", "VAE"],
  ["checkpoints", "检查点"],
  ["upscale_models", "放大模型"],
  ["controlnet", "控制模型"],
];

export function badge(text, kind = "", title = "") {
  const node = create("span", `resource-badge ${kind}`, text);
  if (title !== "") {
    node.title = title;
  }
  return node;
}

export function summary(title, subtitle) {
  const box = create("div", "resource-summary");
  box.append(create("strong", "", title));
  if (subtitle !== "") {
    box.append(create("span", "hint", subtitle));
  }
  return box;
}

export function sectionTitle(text, note = "") {
  const row = create("div", "resource-heading");
  row.append(create("h3", "", text));
  if (note !== "") {
    row.append(create("span", "hint", note));
  }
  return row;
}

// 分区标题与分区级操作使用同一条头部；各页签的按钮位置保持一致。
export function sectionHeader(text, note = "", actions = []) {
  const row = create("div", "resource-heading resource-heading-bar");
  const copy = create("div", "resource-heading-copy");
  copy.append(create("h3", "", text));
  if (note !== "") {
    copy.append(create("span", "hint", note));
  }
  row.append(copy);
  if (actions.length > 0) {
    const toolbar = create("div", "resource-heading-actions");
    for (const action of actions) {
      toolbar.append(action);
    }
    row.append(toolbar);
  }
  return row;
}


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

export function selectorField(label, name, value, values) {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const select = create("select");
  select.name = name;
  const fallback = create("option", "", "默认");
  fallback.value = "";
  select.append(fallback);
  for (const item of values) {
    const option = create("option", "", item);
    option.value = item;
    select.append(option);
  }
  select.value = values.includes(value) ? value : "";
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

export async function fetchModelFileOptions(rootId, category, { q = "", limit = 50, stripCategory = false } = {}) {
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
