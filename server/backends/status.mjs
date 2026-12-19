// 推理后端的运行状态与卸载编排。
//
// 生成请求只负责校验与派发；运行状态在这里统一汇总，避免生成模块同时承担
// 后端探测与生命周期管理。

import { channelLabel } from "../models/channels.mjs";
import { allPresets } from "../models/catalog.mjs";
import {
  COMFYUI_SAMPLERS,
  COMFYUI_SCHEDULERS,
  SDCPP_SAMPLERS,
  SDCPP_SCHEDULERS,
  THENOISE_SAMPLERS,
} from "../models/sampling-options.mjs";
import { activeJobView } from "../generation/jobs.mjs";
import { byChannel } from "./index.mjs";
import * as comfyui from "./comfyui.mjs";
import * as openvino from "./openvino.mjs";
import * as sdCpp from "./sd-cpp.mjs";
import * as thenoise from "./thenoise.mjs";
import * as vigenflow from "./vigenflow.mjs";
import * as ryzenai from "./ryzenai.mjs";

function loadedEntry(preset, channel, detail) {
  return {
    channel,
    presetId: preset?.id ?? null,
    label: preset?.label ?? channelLabel(channel),
    detail,
  };
}

function matchSdCpp(sd) {
  if (sd.state !== "ready") {
    return null;
  }
  return allPresets().find((preset) => preset.nodeId === "local"
    && preset.channel === "sd-cpp"
    && preset.recipe === sd.recipe
    && preset.config.models !== undefined
    && Object.entries(preset.config.models).every(([slot, file]) => sd.models?.[slot] === file)) ?? null;
}

function matchVigenflow(model) {
  if (typeof model !== "string") {
    return null;
  }
  return allPresets().find((preset) => preset.nodeId === "local"
    && preset.channel === "npu"
    && (preset.config.model === model || preset.config.editModel === model)) ?? null;
}

// 各后端在同一个进程内记录最近装载的模型；引擎重启后仍能按权重识别。
export async function runtimeStatus() {
  const [
    sdResult,
    noiseResult,
    comfyResult,
    openvinoResult,
    npuResult,
    ryzenResult,
    comfySamplingResult,
  ] = await Promise.allSettled([
    sdCpp.summary(),
    thenoise.runtime(),
    comfyui.runtime(),
    openvino.runtime(),
    vigenflow.runtime(),
    ryzenai.runtime(),
    comfyui.availableSampling(),
  ]);
  const errors = {};
  const sd = sdResult.status === "fulfilled"
    ? sdResult.value
    : { state: "stopped", models: {}, recipe: null, presetId: null, samplers: [], schedulers: [] };
  const noise = noiseResult.status === "fulfilled" ? noiseResult.value : { running: false, presetId: null };
  const comfy = comfyResult.status === "fulfilled" ? comfyResult.value : { running: false, presetId: null };
  const ov = openvinoResult.status === "fulfilled" ? openvinoResult.value : { running: false, presetId: null };
  const npu = npuResult.status === "fulfilled" ? npuResult.value : { running: false, presetId: null };
  const ryzen = ryzenResult.status === "fulfilled" ? ryzenResult.value : { running: false, presetId: null };
  const comfySampling = comfySamplingResult.status === "fulfilled"
    ? comfySamplingResult.value
    : { samplers: COMFYUI_SAMPLERS, schedulers: COMFYUI_SCHEDULERS };
  for (const [key, result] of [
    ["sd-cpp", sdResult],
    ["thenoise", noiseResult],
    ["comfyui", comfyResult],
    ["openvino", openvinoResult],
    ["npu", npuResult],
    ["ryzenai", ryzenResult],
    ["comfyui-sampling", comfySamplingResult],
  ]) {
    if (result.status === "rejected") {
      errors[key] = result.reason instanceof Error ? result.reason.message : String(result.reason);
    }
  }
  const presets = allPresets();
  const loaded = {};
  if (sd.state === "ready") {
    const preset = presets.find((item) => item.id === sd.presetId) ?? matchSdCpp(sd);
    loaded[preset?.channel ?? "sd-cpp"] = loadedEntry(preset, preset?.channel ?? "sd-cpp", sd.recipe);
  }
  if (noise.running) {
    const preset = presets.find((item) => item.id === noise.presetId) ?? null;
    loaded.thenoise = loadedEntry(preset, "thenoise", "TheNoise 运行时");
  }
  if (comfy.running) {
    const preset = presets.find((item) => item.id === comfy.presetId) ?? null;
    if (preset !== null || comfy.presetId === null) {
      loaded.comfyui = loadedEntry(preset, "comfyui", preset === null ? "ComfyUI 运行时" : "ComfyUI 工作流");
    }
  }
  if (ov.running) {
    const preset = presets.find((item) => item.id === ov.presetId) ?? null;
    loaded.openvino = loadedEntry(preset, "openvino", ov.device ?? "OpenVINO GenAI");
  }
  if (npu.running) {
    const preset = presets.find((item) => item.id === npu.presetId) ?? matchVigenflow(npu.model);
    loaded.npu = loadedEntry(preset, "npu", npu.model ?? "VigenFlow 运行时");
  }
  if (ryzen.running) {
    const preset = presets.find((item) => item.id === ryzen.presetId) ?? null;
    loaded.ryzenai = loadedEntry(preset, "ryzenai", "GenAI-SD 生成中");
  }
  const state = Object.keys(loaded).length > 0 ? "ready" : sd.state;
  const {
    samplers: sdSamplers,
    schedulers: sdSchedulers,
    ...sdBase
  } = sd;
  return {
    ...sdBase,
    state,
    loaded,
    errors,
    sampling: {
      "sd-cpp": {
        samplers: Array.isArray(sdSamplers) && sdSamplers.length > 0 ? sdSamplers : SDCPP_SAMPLERS,
        schedulers: Array.isArray(sdSchedulers) && sdSchedulers.length > 0 ? sdSchedulers : SDCPP_SCHEDULERS,
      },
      comfyui: comfySampling,
      thenoise: {
        samplers: Array.isArray(noise.samplers) && noise.samplers.length > 0 ? noise.samplers : THENOISE_SAMPLERS,
        schedulers: [],
      },
    },
    engines: {
      thenoise: { running: noise.running, presetId: noise.presetId },
      comfyui: { running: comfy.running, presetId: comfy.presetId },
      openvino: { running: ov.running, presetId: ov.presetId },
      npu: { running: npu.running, presetId: npu.presetId },
      ryzenai: { running: ryzen.running, presetId: ryzen.presetId },
      "sd-cpp": { running: sd.state === "ready", presetId: sd.presetId },
    },
  };
}

export async function unloadModel(channel = null) {
  if (activeJobView() !== null) {
    throw new Error("有作业正在运行，先停止作业再卸载模型");
  }
  if (channel !== null) {
    const backend = byChannel(channel);
    if (channel === "sd-cpp") {
      await sdCpp.unload();
    } else if (channel === "comfyui") {
      await comfyui.unload();
    } else {
      backend.stop();
    }
    return await runtimeStatus();
  }
  await Promise.allSettled([
    sdCpp.unload(),
    comfyui.unload(),
    openvino.unload(),
    Promise.resolve(thenoise.stop()),
    Promise.resolve(vigenflow.stop()),
    Promise.resolve(ryzenai.stop()),
  ]);
  return await runtimeStatus();
}
