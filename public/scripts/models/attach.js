// 模型文件接入：检查点直接生成运行方式，其他文件打开预填表单。

import { getJson, postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { openCustomEditor } from "./custom/editor.js";
import { reloadAfterCustomChange } from "./custom/data.js";
import { componentTextWorkflow } from "./shared.js";

function fileLabel(relative) {
  const name = relative.split("/").filter(Boolean).pop() ?? relative;
  return name.replace(/\.[^.]+$/, "");
}

function withoutCategory(relative, category) {
  return relative.slice(`${category}/`.length);
}

// 根据模型根目录与类别，推导自定义模型表单的初始路径与通道。
function draftForModelFile({ root, path, label, family }) {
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

function completeDefaults(group) {
  return Number.isFinite(group?.defaults?.steps) && Number.isFinite(group?.defaults?.cfgScale);
}

function preferredGroup(groups) {
  const complete = groups.filter((group) => completeDefaults(group));
  const textToImage = /文生图|文本生图|text to image/i;
  const textGroups = groups.filter((group) => textToImage.test(group.title));
  return complete.find((group) => group.ready === true && textToImage.test(group.title))
    ?? complete.find((group) => textToImage.test(group.title))
    ?? textGroups.find((group) => group.ready === true && group.clip !== null && group.vae !== null)
    ?? textGroups.find((group) => group.clip !== null && group.vae !== null)
    ?? complete.find((group) => group.ready === true)
    ?? complete[0]
    ?? groups.find((group) => group.ready === true && group.clip !== null && group.vae !== null)
    ?? groups.find((group) => group.clip !== null && group.vae !== null)
    ?? groups[0]
    ?? null;
}

async function comfyCompanions(path) {
  try {
    return await getJson(`/api/models/comfyui/companions?path=${encodeURIComponent(path)}`);
  } catch {
    return null;
  }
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
  const draft = draftForModelFile({ root, path, label, family });
  if (root === "comfyui") {
    const companions = await comfyCompanions(path);
    if (companions !== null && Array.isArray(companions.groups) && companions.groups.length > 0) {
      draft.companions = companions;
      const group = preferredGroup(companions.groups);
      if (group !== null) {
        draft.templateTitle = group.title;
        if (group.clip !== null) {
          draft.config.clip = group.clip.loader;
        }
        if (group.clip2 !== null && group.clip2 !== undefined) {
          draft.config.clip2 = group.clip2.loader;
        }
        if (group.vae !== null) {
          draft.config.vae = group.vae.loader;
        }
        if (typeof group.defaults?.clipType === "string" && group.defaults.clipType !== "") {
          draft.config.clipType = group.defaults.clipType;
        }
        const textWorkflow = typeof group.textWorkflow === "string" && group.textWorkflow !== ""
          ? group.textWorkflow
          : componentTextWorkflow(group.defaults?.latentType);
        if (textWorkflow !== "") {
          draft.config.textToImage = textWorkflow;
        }
        draft.config.referenceEdit = typeof group.referenceWorkflow === "string"
          ? group.referenceWorkflow
          : "component-image-to-image.json";
        draft.config.inpaint = typeof group.inpaintWorkflow === "string"
          ? group.inpaintWorkflow
          : "component-inpaint.json";
        if (typeof group.defaults?.promptStyle === "string") {
          draft.promptStyle = group.defaults.promptStyle;
        }
        if (group.guide !== null && typeof group.guide === "object") {
          draft.guide = group.guide;
        }
        for (const key of ["steps", "cfgScale", "width", "height", "sizeMultiple"]) {
          if (Number.isFinite(group.defaults?.[key])) {
            draft[key] = group.defaults[key];
          }
        }
      }
    }
  }
  await openCustomEditor(null, draft);
  setStatus("请确认 ComfyUI 组件与工作流", path);
  return { opened: true };
}
