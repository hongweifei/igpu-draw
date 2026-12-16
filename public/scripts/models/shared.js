// 模型管理器共享的模型分组、路径、摘要与编辑框辅助。

import { el } from "../core/dom.js";
import { create } from "../core/ui.js";
import { modelState } from "./state.js";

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
function platform() {
  return modelState.baseView?.platform ?? modelState.platform ?? null;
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
