// ComfyUI 工作流装配：把模板、提示词、模型槽位与加速选项转换成 API 工作流。
//
// 只做纯数据变换，不发起 HTTP 请求；模板节点查找、GGUF 加载器替换与
// EasyCache 节点插入都在这里完成。

import { runtimeSettings } from "../core/runtime-settings.mjs";
import { resolveTensorRTEngine } from "../models/comfyui/extensions/tensorrt-store.mjs";
import { findSamplingTargets } from "../workflows/sampling.mjs";
import { applyMIGraphX, applyRocmNinodes, applyTensorRTLoader } from "./comfyui-acceleration.mjs";
import { applyLoras } from "./comfyui-lora.mjs";

function applyGgufLoaders(workflow, meta, values) {
  if (meta.unet !== undefined && typeof values.unet === "string" && values.unet.toLowerCase().endsWith(".gguf")) {
    const node = workflow[meta.unet[0]];
    if (node !== undefined) {
      node.class_type = "UnetLoaderGGUF";
      delete node.inputs.weight_dtype;
      delete node.inputs.device;
    }
  }
  const clipNodeId = meta.clip?.[0] ?? meta.clip2?.[0];
  if (clipNodeId !== undefined) {
    const node = workflow[clipNodeId];
    if (node !== undefined && node.class_type === "DualCLIPLoader") {
      const usesGguf = [values.clip, values.clip2]
        .some((value) => typeof value === "string" && value.toLowerCase().endsWith(".gguf"));
      if (usesGguf) {
        node.class_type = "DualCLIPLoaderGGUF";
        delete node.inputs.device;
      }
    } else if (meta.clip !== undefined && typeof values.clip === "string" && values.clip.toLowerCase().endsWith(".gguf")) {
      const node = workflow[meta.clip[0]];
      if (node !== undefined) {
        node.class_type = "CLIPLoaderGGUF";
        delete node.inputs.device;
      }
    }
  }
  if (typeof values.checkpoint === "string" && values.checkpoint.toLowerCase().endsWith(".gguf")) {
    throw new Error("GGUF 检查点不受支持，请按扩散模型与文本编码器分别选择 GGUF 文件");
  }
}

function applyEasyCache(workflow, modelSource, config) {
  if (config.enabled !== true || !Array.isArray(modelSource) || typeof modelSource[0] !== "string") {
    return;
  }
  const lazy = config.kind === "lazy";
  const id = lazy ? "lazycache-1" : "easycache-1";
  workflow[id] = {
    class_type: lazy ? "LazyCache" : "EasyCache",
    inputs: {
      model: modelSource,
      reuse_threshold: config.threshold,
      start_percent: config.startPercent,
      end_percent: config.endPercent,
      verbose: false,
    },
  };
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (nodeId === id) {
      continue;
    }
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (!Array.isArray(value) || value.length !== 2) {
        continue;
      }
      if (value[0] === modelSource[0] && value[1] === modelSource[1]) {
        node.inputs[input] = [id, 0];
      }
    }
  }
}

export function outputImages(entry) {
  const images = [];
  for (const output of Object.values(entry.outputs ?? {})) {
    for (const image of output.images ?? []) {
      images.push(image);
    }
  }
  return images;
}

export function buildWorkflow(template, values) {
  const workflow = structuredClone(template.workflow);
  const meta = template.meta;

  const setInput = (nodeId, key, value) => {
    const node = workflow[nodeId];
    if (node === undefined) {
      throw new Error(`工作流模板缺少节点 ${nodeId}`);
    }
    node.inputs[key] = value;
  };
  const setPrompt = (nodeId, value, label) => {
    const node = workflow[nodeId];
    if (node === undefined) {
      throw new Error(`工作流模板缺少${label}节点 ${nodeId}`);
    }
    if (Object.hasOwn(node.inputs, "text")) {
      node.inputs.text = value;
      return;
    }
    if (Object.hasOwn(node.inputs, "value")) {
      node.inputs.value = value;
      return;
    }
    throw new Error(`工作流模板的${label}节点 ${nodeId} 没有文本输入`);
  };

  if (meta.positive !== undefined) {
    setPrompt(meta.positive, values.prompt, "正向提示词");
  }
  if (meta.negative !== undefined) {
    setPrompt(meta.negative, values.negativePrompt, "负向提示词");
  }
  // inputs 逐项声明变量要写进哪个节点的哪个输入。
  // 一个变量可以同时写入多个节点，例如采样尺寸与空潜变量尺寸。
  for (const [name, target] of Object.entries(meta.inputs ?? {})) {
    if (values[name] === undefined) {
      continue;
    }
    const targets = Array.isArray(target[0]) ? target : [target];
    for (const [nodeId, key] of targets) {
      setInput(nodeId, key, values[name]);
    }
  }
  // 未显式声明采样器或调度器绑定的工作流按节点类型自动写入。
  const samplingTargets = findSamplingTargets(workflow);
  const applySampling = (target, value, mapped) => {
    if (mapped !== undefined || target === null || typeof value !== "string" || value === "") {
      return;
    }
    setInput(target.nodeId, target.key, value);
  };
  applySampling(samplingTargets.sampler, values.sampler, meta.inputs?.sampler);
  applySampling(samplingTargets.scheduler, values.scheduler, meta.inputs?.scheduler);
  if (meta.prefix !== undefined) {
    setInput(meta.prefix, "filename_prefix", values.filenamePrefix);
  }
  if (meta.image !== undefined) {
    setInput(meta.image, "image", values.referenceImage);
  }
  if (meta.mask !== undefined) {
    setInput(meta.mask, "image", values.maskImage);
  }
  if (meta.checkpoint !== undefined) {
    setInput(meta.checkpoint[0], meta.checkpoint[1], values.checkpoint);
  }
  for (const name of ["unet", "clip", "clip2", "vae"]) {
    if (meta[name] !== undefined && values[name] !== undefined) {
      setInput(meta[name][0], meta[name][1], values[name]);
    }
  }
  applyGgufLoaders(workflow, meta, values);
  if (values.accelerator === "tensorrt" && (values.loras ?? []).length > 0) {
    throw new Error("TensorRT 加速模型暂不支持 LoRA");
  }
  const modelOutput = applyLoras(workflow, meta, values.loras ?? []);
  let modelSource = modelOutput.model;
  if (values.accelerator === "rocm-ninodes") {
    applyRocmNinodes(workflow, { sampler: values.preview !== true });
    if (!Object.values(workflow).some((node) => typeof node.class_type === "string" && node.class_type.startsWith("ROCm"))) {
      throw new Error("当前工作流不含 ROCm Ninodes 可替换的采样或解码节点");
    }
  } else if (values.accelerator === "tensorrt") {
    const engine = resolveTensorRTEngine({
      checkpoint: typeof values.checkpoint === "string" ? values.checkpoint : "",
      engine: typeof values.acceleratorEngine === "string" ? values.acceleratorEngine : "",
    });
    modelSource = applyTensorRTLoader(workflow, modelSource, engine);
  } else if (values.accelerator === "migraphx") {
    modelSource = applyMIGraphX(workflow, modelSource, {
      modelType: values.acceleratorModelType,
      batchSize: values.batchSize,
      width: values.width,
      height: values.height,
      context: values.acceleratorContext === true,
    });
  }
  applyEasyCache(workflow, modelSource, runtimeSettings().comfyui.easyCache);
  return workflow;
}
