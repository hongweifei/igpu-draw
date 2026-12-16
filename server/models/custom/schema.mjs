// 自定义模型预设校验：通道白名单、硬件匹配与按通道归一化的配置字段。
//
// 每个通道只接受该后端真正能消费的字段，文件路径必须位于对应模型根目录内；
// ComfyUI 工作流必须是当前机器工作流库中的名称。

import { randomUUID } from "node:crypto";
import path from "node:path";
import { cleanText } from "../../core/util.mjs";
import { engineCompatible, findEngine } from "../../engines/registry.mjs";
import { channelEngineId } from "../channels.mjs";
import {
  CHECKPOINT_ACCELERATORS,
  modelTypeOptions,
  modelTypeValid,
} from "../comfyui/extensions/model-meta.mjs";
import { workflowExists } from "../../workflows/index.mjs";

const CHANNELS = new Set(["comfyui", "thenoise", "sd-cpp", "npu"]);
const CHAT_STYLES = new Set(["tags", "natural"]);

export function assertChannelHardware(channel) {
  if (!CHANNELS.has(channel)) {
    return;
  }
  const engineId = channelEngineId(channel);
  if (engineId === null) {
    return;
  }
  const engine = findEngine(engineId);
  if (engine !== null && !engineCompatible(engine)) {
    throw new Error(`${engine.label} 与当前硬件不匹配，不能接入 ${channel} 通道`);
  }
}

function integer(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    return fallback;
  }
  return number;
}

function relativePath(value, label) {
  const text = cleanText(value, 500).replace(/\\/g, "/");
  if (text === "") {
    throw new Error(`请填写${label}`);
  }
  if (path.isAbsolute(text) || text.startsWith("../") || text.includes("/../") || text.includes("\0")) {
    throw new Error(`${label}必须是模型目录内的相对路径`);
  }
  return text;
}

function loaderName(value, label, categories) {
  const relative = relativePath(value, label);
  for (const category of categories) {
    const prefix = `${category}/`;
    if (relative.startsWith(prefix)) {
      return relative.slice(prefix.length);
    }
  }
  return relative;
}

function workflowName(value, label) {
  const text = cleanText(value, 200);
  if (text === "") {
    return "";
  }
  if (text !== path.basename(text) || !text.endsWith(".json")) {
    throw new Error(`${label}必须是 workflows 目录里的 JSON 文件名`);
  }
  if (!workflowExists(text)) {
    throw new Error(`${label}不存在：${text}`);
  }
  return text;
}

function applyAccelerator(config, source, { checkpointMode }) {
  const accelerator = cleanText(source.accelerator, 40);
  if (accelerator === "") {
    return config;
  }
  if (!CHECKPOINT_ACCELERATORS.has(accelerator)) {
    throw new Error(`未知的加速扩展：${accelerator}`);
  }
  if (accelerator === "rocm-ninodes") {
    config.accelerator = accelerator;
    return config;
  }
  if (!checkpointMode) {
    throw new Error("TensorRT 与 MIGraphX 目前只为检查点模型提供加速配置");
  }
  const options = modelTypeOptions(accelerator);
  const requested = cleanText(source.acceleratorModelType, 60);
  const modelType = requested === "" ? options[0]?.value ?? "" : requested;
  if (!modelTypeValid(accelerator, modelType)) {
    throw new Error("加速模型类型不受支持");
  }
  config.accelerator = accelerator;
  config.acceleratorModelType = modelType;
  if (accelerator === "tensorrt") {
    const engine = cleanText(source.acceleratorEngine, 300);
    if (engine !== "") {
      config.acceleratorEngine = engine;
    }
  } else if (source.acceleratorContext === true) {
    config.acceleratorContext = true;
  }
  return config;
}

function channelConfig(channel, raw) {
  const source = raw.config !== null && typeof raw.config === "object" ? raw.config : raw;
  if (channel === "comfyui") {
    if (source.workflowOnly === true) {
      if (cleanText(source.accelerator, 40) !== "") {
        throw new Error("工作流模式不需要配置加速扩展");
      }
      const textToImage = workflowName(source.textToImage, "文生图工作流");
      if (textToImage === "") {
        throw new Error("工作流模式需要指定 API 工作流");
      }
      const config = { workflowOnly: true, textToImage };
      const reference = workflowName(source.referenceEdit, "参考图工作流");
      if (reference !== "") {
        config.referenceEdit = reference;
      }
      const inpaint = workflowName(source.inpaint, "局部重绘工作流");
      if (inpaint !== "") {
        config.inpaint = inpaint;
      }
      return config;
    }
    const checkpoint = cleanText(source.checkpoint, 500).replace(/\\/g, "/");
    if (checkpoint !== "") {
      const config = {
        checkpoint: loaderName(checkpoint, "ComfyUI 检查点", ["checkpoints"]),
        textToImage: workflowName(source.textToImage, "文生图工作流") || "checkpoint-text-to-image.json",
      };
      config.referenceEdit = workflowName(source.referenceEdit, "参考图工作流") || "checkpoint-image-to-image.json";
      config.inpaint = workflowName(source.inpaint, "局部重绘工作流") || "checkpoint-inpaint.json";
      return applyAccelerator(config, source, { checkpointMode: true });
    }
    const unet = loaderName(source.unet, "扩散模型", ["diffusion_models", "unet"]);
    const clip = loaderName(source.clip, "文本编码器", ["text_encoders", "clip"]);
    const vae = loaderName(source.vae, "VAE", ["vae"]);
    const textToImage = workflowName(source.textToImage, "文生图工作流");
    if (textToImage === "") {
      throw new Error("组件模式需要指定文生图工作流");
    }
    const clipType = cleanText(source.clipType, 80);
    if (clipType !== "" && !/^[A-Za-z0-9_]+$/.test(clipType)) {
      throw new Error("CLIP 类型格式不正确");
    }
    const config = { unet, clip, vae, textToImage };
    const clip2 = cleanText(source.clip2, 500).replace(/\\/g, "/");
    if (clip2 !== "") {
      config.clip2 = loaderName(clip2, "第二文本编码器", ["text_encoders", "clip"]);
    }
    if (clipType !== "") {
      config.clipType = clipType;
    }
    const reference = workflowName(source.referenceEdit, "参考图工作流");
    if (reference !== "") {
      config.referenceEdit = reference;
    }
    const inpaint = workflowName(source.inpaint, "局部重绘工作流");
    if (inpaint !== "") {
      config.inpaint = inpaint;
    }
    return applyAccelerator(config, source, { checkpointMode: false });
  }

  if (channel === "thenoise") {
    return {
      dit: relativePath(source.dit, "扩散模型"),
      vae: relativePath(source.vae, "VAE"),
      textEncoder: relativePath(source.textEncoder, "文本编码器"),
      edit: source.edit === true,
    };
  }

  if (channel === "sd-cpp") {
    const recipe = cleanText(source.recipe, 120);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(recipe)) {
      throw new Error("stable-diffusion.cpp recipe 格式不正确");
    }
    let models = source.models;
    if (typeof models === "string") {
      try {
        models = JSON.parse(models);
      } catch {
        throw new Error("模型槽位必须是合法 JSON");
      }
    }
    if (models === null || typeof models !== "object" || Array.isArray(models)) {
      throw new Error("模型槽位必须是对象");
    }
    const normalized = {};
    for (const [slot, file] of Object.entries(models)) {
      if (!/^[a-z0-9_]+$/i.test(slot)) {
        throw new Error(`模型槽位名称不合法：${slot}`);
      }
      normalized[slot] = relativePath(file, `槽位 ${slot} 的模型路径`);
    }
    if (Object.keys(normalized).length === 0) {
      throw new Error("至少需要一个模型槽位");
    }
    return {
      recipe,
      models: normalized,
      nativeReferences: source.nativeReferences === true,
    };
  }

  const model = cleanText(source.model, 160);
  if (model === "") {
    throw new Error("请填写 VigenFlow 模型标识");
  }
  const config = {
    model,
    referenceLimit: integer(source.referenceLimit, 4, 0, 10),
  };
  const editModel = cleanText(source.editModel, 160);
  if (editModel !== "") {
    config.editModel = editModel;
  }
  return config;
}

export function normalizeCustomPreset(input, existing = null) {
  const label = cleanText(input.label, 120);
  if (label === "") {
    throw new Error("请填写模型名称");
  }
  const channel = cleanText(input.channel, 30);
  if (!CHANNELS.has(channel)) {
    throw new Error("未知的生成通道");
  }
  const promptStyle = CHAT_STYLES.has(input.promptStyle) ? input.promptStyle : "natural";
  const config = channelConfig(channel, input);
  const steps = integer(input.steps, 20, 1, 100);
  const sizeMultiple = integer(input.sizeMultiple, 16, 1, 128);
  const align = (value, fallback) => {
    const number = integer(value, fallback, 64, 4096);
    return Math.max(sizeMultiple, Math.min(4096, Math.floor(number / sizeMultiple) * sizeMultiple));
  };
  const width = align(input.width, 1024);
  const height = align(input.height, 1024);
  const maxSize = Math.max(width, height, integer(input.maxSize, Math.max(width, height), 64, 4096));
  const minSize = Math.min(integer(input.minSize, 64, 1, maxSize), width, height, maxSize);
  const family = cleanText(input.family, 120) || label;
  const siteBaseModels = Array.isArray(input.siteBaseModels)
    ? input.siteBaseModels.map((item) => cleanText(item, 80)).filter((item) => item !== "").slice(0, 12)
    : [];
  const id = existing?.id ?? `custom-${randomUUID().slice(0, 8)}`;
  return {
    id,
    label,
    note: cleanText(input.note, 300),
    recipe: channel === "sd-cpp" ? config.recipe : cleanText(input.recipe, 80) || id,
    family,
    promptStyle,
    steps,
    cfgScale: Math.min(20, Math.max(0, Number(input.cfgScale) || 1)),
    width,
    height,
    sizeMultiple,
    minSize,
    maxSize,
    channel,
    siteBaseModels,
    config,
    custom: true,
  };
}
