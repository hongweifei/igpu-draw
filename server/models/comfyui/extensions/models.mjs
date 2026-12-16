// 加速扩展的模型接入视图与动作：连接扩展目录、检查点目标、TensorRT 构建与加速模型创建。

import { HttpError } from "../../../core/http.mjs";
import { MODEL_PROFILES } from "../../model-profiles.mjs";
import { nunchakuCatalog } from "../../nunchaku-catalog.mjs";
import {
  modelMetaFor,
  modelTypeValid,
} from "./model-meta.mjs";
import { modelTaskRunning, modelTaskView, resetModelTask, startTensorRTBuild } from "./model-tasks.mjs";
import {
  checkpointTargets,
  createAcceleratedPreset,
  listCheckpointFiles,
  tensorRTEngineFor,
} from "./model-targets.mjs";

export { modelTaskRunning };

export function modelIntegrationView(entry, { home, installed, supported }) {
  const meta = modelMetaFor(entry.id);
  if (meta === null) {
    return null;
  }
  const base = {
    kind: meta.kind,
    title: meta.title,
    detail: meta.detail,
    supportedModels: Array.isArray(meta.supportedModels) ? meta.supportedModels : [],
    action: meta.action ?? "",
    actionLabel: meta.actionLabel ?? "",
    modelTypes: Array.isArray(meta.modelTypes) ? meta.modelTypes : [],
    targets: [],
    task: modelTaskView(entry.id),
  };
  if (meta.kind === "catalog") {
    return {
      ...base,
      count: nunchakuCatalog().length,
      profileCount: MODEL_PROFILES.length,
    };
  }
  if (meta.kind === "checkpoint") {
    return {
      ...base,
      targets: installed && supported && home !== "" ? checkpointTargets(home, entry.id) : [],
      ready: installed && supported,
    };
  }
  return base;
}

function validateCheckpoint(checkpoint) {
  const value = typeof checkpoint === "string" ? checkpoint.trim() : "";
  if (value === "") {
    throw new HttpError(400, "请选择检查点模型");
  }
  if (!listCheckpointFiles().includes(value)) {
    throw new HttpError(404, `ComfyUI 检查点目录中没有模型：${value}`);
  }
  return value;
}

function validateModelType(entry, modelType) {
  const value = typeof modelType === "string" ? modelType.trim() : "";
  const options = modelMetaFor(entry.id)?.modelTypes ?? [];
  if (options.length === 0) {
    return "";
  }
  if (!modelTypeValid(entry.id, value)) {
    throw new HttpError(400, "请选择受支持的加速模型类型");
  }
  return value;
}

export async function startExtensionModelAction(entry, input, { home }) {
  const meta = modelMetaFor(entry.id);
  if (meta?.kind !== "checkpoint" || typeof meta.action !== "string" || meta.action === "") {
    throw new HttpError(422, "当前加速扩展不需要创建模型");
  }
  if (modelTaskRunning()) {
    throw new HttpError(409, "已有加速模型任务正在运行，请稍候");
  }
  const checkpoint = validateCheckpoint(input?.checkpoint);
  if (meta.action === "tensorrt") {
    const modelType = validateModelType(entry, input?.modelType);
    const existing = tensorRTEngineFor(home, checkpoint, modelType);
    if (existing !== null) {
      const preset = await createAcceleratedPreset("tensorrt", checkpoint, {
        modelType,
        engine: existing.engine,
      });
      resetModelTask("tensorrt");
      return { preset, building: false };
    }
    startTensorRTBuild({ home, checkpoint, modelType });
    return { preset: null, building: true };
  }
  if (meta.action === "migraphx") {
    const modelType = validateModelType(entry, input?.modelType);
    const preset = await createAcceleratedPreset("migraphx", checkpoint, {
      modelType,
      context: input?.context === true,
    });
    resetModelTask("migraphx");
    return { preset, building: false };
  }
  if (meta.action === "rocm-ninodes") {
    const preset = await createAcceleratedPreset("rocm-ninodes", checkpoint);
    resetModelTask("rocm-ninodes");
    return { preset, building: false };
  }
  throw new HttpError(422, "未知的加速模型动作");
}
