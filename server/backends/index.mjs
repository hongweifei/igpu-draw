// 推理后端的统一入口。
//
// 每个后端模块导出一致的生命周期：start、stop、load、generate 与 runtime。
// 装载接收作业上下文，报告阶段并响应停止；运行状态供模型管理汇总。
// 通道与引擎的标识在这里汇合：VigenFlow 的引擎标识是 vigenflow，通道标识是 npu。

import * as sdCpp from "./sd-cpp.mjs";
import * as thenoise from "./thenoise.mjs";
import * as comfyui from "./comfyui.mjs";
import * as vigenflow from "./vigenflow.mjs";
import * as ryzenai from "./ryzenai.mjs";
import * as openvino from "./openvino.mjs";
import * as external from "./external.mjs";

const BACKENDS = [sdCpp, thenoise, comfyui, openvino, vigenflow, ryzenai, external];

export function byChannel(channel) {
  const backend = BACKENDS.find((item) => item.channel === channel);
  if (backend === undefined) {
    throw new Error(`未知的通道：${channel}`);
  }
  return backend;
}

export function byEngine(engineId) {
  const backend = BACKENDS.find((item) => item.engineId === engineId);
  if (backend === undefined) {
    throw new Error(`未知的引擎：${engineId}`);
  }
  return backend;
}

export function stopAll() {
  for (const backend of BACKENDS) {
    backend.stop();
  }
}