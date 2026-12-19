// 模型采样能力：从工作流与通道配置推导采样器、调度器默认值与可调整性。

import { loadWorkflow } from "../workflows/index.mjs";
import { findSamplingTargets } from "../workflows/sampling.mjs";

const CACHE_MS = 1500;
let cacheAt = 0;
const cache = new Map();

function workflowSampling(name) {
  if (Date.now() - cacheAt > CACHE_MS) {
    cacheAt = Date.now();
    cache.clear();
  }
  if (cache.has(name)) {
    return cache.get(name);
  }
  let value = { sampler: "", scheduler: "", samplerEditable: false, schedulerEditable: false };
  try {
    const loaded = loadWorkflow(name);
    const targets = findSamplingTargets(loaded.workflow);
    value = {
      sampler: targets.sampler?.value ?? "",
      scheduler: targets.scheduler?.value ?? "",
      samplerEditable: targets.sampler !== null,
      schedulerEditable: targets.scheduler !== null,
    };
  } catch {
    // 工作流缺失时按固定参数处理。
  }
  cache.set(name, value);
  return value;
}

const UNSUPPORTED = {
  sampler: "",
  scheduler: "",
  samplerEditable: false,
  schedulerEditable: false,
};

export function presetSampling(preset) {
  if (preset === null || typeof preset !== "object") {
    return { ...UNSUPPORTED };
  }
  if (preset.nodeLocal === false) {
    return {
      sampler: typeof preset.sampler === "string" ? preset.sampler : "",
      scheduler: typeof preset.scheduler === "string" ? preset.scheduler : "",
      samplerEditable: preset.samplerEditable === true,
      schedulerEditable: preset.schedulerEditable === true,
    };
  }
  if (preset.channel === "comfyui") {
    const config = preset.config !== null && typeof preset.config === "object" ? preset.config : {};
    const name = config.textToImage ?? config.referenceEdit ?? config.inpaint;
    if (typeof name === "string" && name !== "") {
      return workflowSampling(name);
    }
    return { ...UNSUPPORTED };
  }
  if (preset.channel === "thenoise") {
    const configured = typeof preset.config?.sampler === "string" ? preset.config.sampler : "";
    return {
      sampler: configured === "" ? "euler" : configured,
      scheduler: "",
      samplerEditable: true,
      schedulerEditable: false,
    };
  }
  if (preset.channel === "sd-cpp") {
    return {
      sampler: typeof preset.sampler === "string" ? preset.sampler : "",
      scheduler: typeof preset.scheduler === "string" ? preset.scheduler : "",
      samplerEditable: true,
      schedulerEditable: true,
    };
  }
  return { ...UNSUPPORTED };
}
