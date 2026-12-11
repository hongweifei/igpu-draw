// 模型文件接入：检查点直接生成运行方式，其他文件打开预填表单。

import { postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { openCustomEditor, reloadAfterCustomChange } from "./custom.js";

function fileLabel(relative) {
  const name = relative.split("/").filter(Boolean).pop() ?? relative;
  return name.replace(/\.[^.]+$/, "");
}

function withoutCategory(relative, category) {
  return relative.slice(`${category}/`.length);
}

// 根据模型根目录与类别，推导自定义模型表单的初始路径与通道。
export function draftForModelFile({ root, path, label, family }) {
  const category = path.split("/")[0] ?? "";
  const cleanLabel = typeof label === "string" ? label.trim() : "";
  const name = cleanLabel === "" ? fileLabel(path) : cleanLabel;
  const cleanFamily = typeof family === "string" ? family.trim() : "";
  const config = {};
  let channel = "comfyui";
  if (root === "comfyui") {
    if (category === "diffusion_models") {
      config.unet = withoutCategory(path, category);
    } else if (category === "text_encoders") {
      config.clip = withoutCategory(path, category);
    } else if (category === "vae") {
      config.vae = withoutCategory(path, category);
    } else if (category === "checkpoints") {
      config.checkpoint = withoutCategory(path, category);
    }
  } else {
    channel = "thenoise";
    if (category === "diffusion_models") {
      config.dit = path;
    } else if (category === "text_encoders") {
      config.textEncoder = path;
    } else if (category === "vae") {
      config.vae = path;
    } else if (category === "checkpoints") {
      channel = "sd-cpp";
      config.recipe = "";
      config.models = { model: path };
    } else {
      channel = "comfyui";
    }
  }
  return {
    label: name,
    family: cleanFamily === "" ? name : cleanFamily,
    note: `从模型文件接入：${path}`,
    channel,
    config,
    promptStyle: "tags",
    steps: 20,
    cfgScale: 7,
    width: 1024,
    height: 1024,
    sizeMultiple: 16,
    maxSize: 2048,
  };
}

export async function attachModelFile({ root, path, label, family }) {
  if (root === "comfyui" && path.startsWith("checkpoints/")) {
    const result = await postJson("/api/models/attach", { root, path, label, family });
    await reloadAfterCustomChange(result.preset?.id ?? null);
    const preset = result.preset;
    const detail = preset?.label ?? fileLabel(path);
    setStatus(result.existing ? "模型已经接入" : "模型已接入", detail);
    showToast(result.existing ? "模型已经接入" : "模型已接入", {
      detail,
      kind: result.existing ? "info" : "success",
    });
    return { opened: false, result };
  }
  await openCustomEditor(null, draftForModelFile({ root, path, label, family }));
  setStatus("请确认模型运行方式", path);
  return { opened: true };
}
