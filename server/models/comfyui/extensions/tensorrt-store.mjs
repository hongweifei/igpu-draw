// TensorRT 引擎索引：记录检查点与已构建引擎的对应关系。
//
// 引擎文件由 ComfyUI TensorRT 插件写入 output/tensorrt 或 models/tensorrt；
// 这里只保存轻量元数据，生成时按检查点解析引擎名称与模型类型。

import { readMachineSetting, writeMachineSetting } from "../../../core/machine-settings.mjs";

const SETTING_KEY = "tensorrt-engines";

function cleanEntry(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const checkpoint = typeof value.checkpoint === "string" ? value.checkpoint.trim() : "";
  const engine = typeof value.engine === "string" ? value.engine.trim() : "";
  const modelType = typeof value.modelType === "string" ? value.modelType.trim() : "";
  if (checkpoint === "" || engine === "" || modelType === "") {
    return null;
  }
  return {
    checkpoint,
    engine,
    modelType,
    builtAt: Number.isFinite(Number(value.builtAt)) ? Number(value.builtAt) : 0,
  };
}

export function tensorRTEngines() {
  const stored = readMachineSetting(SETTING_KEY, []);
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored.map(cleanEntry).filter((entry) => entry !== null);
}

export function saveTensorRTEngine(entry) {
  const clean = cleanEntry(entry);
  if (clean === null) {
    throw new Error("TensorRT 引擎信息不完整");
  }
  const next = [
    clean,
    ...tensorRTEngines().filter((item) => !(item.checkpoint === clean.checkpoint && item.modelType === clean.modelType)),
  ].slice(0, 200);
  writeMachineSetting(SETTING_KEY, next);
  return clean;
}

export function findTensorRTEngine({ checkpoint = "", engine = "" } = {}) {
  const list = tensorRTEngines();
  if (engine !== "") {
    const exact = list.find((item) => item.engine === engine && (checkpoint === "" || item.checkpoint === checkpoint));
    if (exact !== undefined) {
      return exact;
    }
  }
  if (checkpoint !== "") {
    return list.find((item) => item.checkpoint === checkpoint) ?? null;
  }
  return null;
}

export function resolveTensorRTEngine({ checkpoint = "", engine = "" } = {}) {
  const found = findTensorRTEngine({ checkpoint, engine });
  if (found === null) {
    throw new Error("尚未为该检查点构建 TensorRT 引擎，请先在 ComfyUI 模型库的加速扩展中构建引擎");
  }
  return { engine: found.engine, modelType: found.modelType };
}
