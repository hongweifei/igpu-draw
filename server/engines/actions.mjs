// 引擎操作：安装、启动、停止与权重准备。
//
// 安装与权重准备是后台作业，接口立即返回，界面轮询 /api/engines 看进度。
// 启动与停止等待后端完成，失败时把原因交给调用方。

import { findPreset } from "../models/catalog.mjs";
import { byEngine } from "../backends/index.mjs";
import { installEngine, installState } from "./installer.mjs";
import { enginePriority, hardwareProfile } from "../core/hardware.mjs";
import { PLATFORM, platformLabel } from "../core/platform.mjs";
import { ENGINES, configureEnginePath, engineCompatible, engineStates, engineSupported, findEngine } from "./registry.mjs";
import { installedVersion } from "./version.mjs";
import { prepareStates, prepareWeights, weightModels } from "./weights.mjs";

export async function enginesView() {
  const hardware = hardwareProfile();
  const states = await engineStates();
  const engines = states.map((engine) => {
    const version = installedVersion(findEngine(engine.id), engine.directory);
    const view = {
      ...engine,
      version: version.version,
      versionSource: version.source,
    };
    if (engine.id === "comfyui" || engine.id === "thenoise" || engine.id === "openvino") {
      return { ...view, acceleration: byEngine(engine.id).accelerationProfile() };
    }
    return view;
  });
  return {
    platform: PLATFORM,
    platformLabel: platformLabel(),
    hardware,
    engines: engines.sort((left, right) => enginePriority(left.id, hardware) - enginePriority(right.id, hardware)),
    installs: Object.fromEntries(ENGINES.map((engine) => [engine.id, installState(engine.id)])),
    weights: weightModels(),
    prepares: prepareStates(),
  };
}

export async function engineAction(id, action, body) {
  const engine = findEngine(id);
  if (engine === null) {
    throw new Error(`未知的引擎：${id}`);
  }
  if (!engineSupported(engine)) {
    throw new Error(`${engine.label} 不支持当前平台：${platformLabel()}`);
  }
  if (action !== "stop" && !engineCompatible(engine)) {
    throw new Error(`${engine.label} 与当前硬件不匹配`);
  }
  const backend = byEngine(id);

  if (action === "install") {
    if (engine.install === null) {
      throw new Error(engine.installHint ?? `${engine.label} 没有可自动安装的发行包`);
    }
    // 安装会整体替换引擎目录，运行中的引擎占着文件，先停止再安装。
    backend.stop();
    const task = await installEngine(id);
    return { id, status: "installing", taskId: task.id };
  }

  if (action === "configure") {
    const configured = await configureEnginePath(engine, body.path);
    return { id, status: "configured", directory: configured.directory };
  }

  if (action === "prepare") {
    if (id !== "vigenflow") {
      throw new Error(`${engine.label} 的权重不由工作台准备`);
    }
    if (typeof body.model !== "string" || body.model === "") {
      throw new Error("缺少要准备的模型");
    }
    return prepareWeights(body.model, body.force === true);
  }

  if (action === "stop") {
    backend.stop();
    return { id, status: "stopped" };
  }

  if (action !== "start") {
    throw new Error(`未知的引擎操作：${action}`);
  }
  const preset = body.preset === undefined ? null : findPreset(body.preset);
  if (preset !== null && (preset.nodeId !== "local" || preset.nodeLocal === false)) {
    throw new Error("远程节点模型不由本机引擎管理");
  }
  await backend.start(preset);
  return { id, status: "running" };
}