// 运行方式就绪状态：引擎已安装，权重已下载或已缓存。
//
// 选择器、网关目标与模型目录共用同一份判断，避免界面列出无法直接运行的模型。

import { runtimeCompatible as thenoiseCompatible } from "../backends/thenoise.mjs";
import { engineCompatible, engineSupported, findEngine, locateEngine } from "../engines/registry.mjs";
import { channelEngineId } from "./channels.mjs";
import { modelView } from "./inventory.mjs";
import { ryzenAiModelView } from "./ryzenai.mjs";

// 在线模型与按需模型不需要本地权重，其余运行方式按模型清单的就绪状态判断。
export async function withReadiness(view) {
  const inventory = await modelView();
  const byId = new Map(inventory.presets.map((preset) => [preset.id, preset]));
  const ryzenById = new Map(ryzenAiModelView().items.map((item) => [item.id, item]));
  const installed = new Map();
  const supported = new Map();
  const enginePlatformSupported = (channel) => {
    const engineId = channelEngineId(channel);
    if (engineId === null) {
      return true;
    }
    if (!supported.has(engineId)) {
      const engine = findEngine(engineId);
      supported.set(engineId, engine === null || engineSupported(engine));
    }
    return supported.get(engineId);
  };
  const engineInstalled = (channel) => {
    const engineId = channelEngineId(channel);
    if (engineId === null) {
      return true;
    }
    if (!installed.has(engineId)) {
      const engine = findEngine(engineId);
      installed.set(engineId, engine !== null
        && engineSupported(engine)
        && engineCompatible(engine)
        && locateEngine(engine) !== null
        && (engineId !== "thenoise" || thenoiseCompatible()));
    }
    return installed.get(engineId);
  };
  for (const preset of view.presets) {
    const local = preset.nodeLocal !== false;
    preset.platformSupported = enginePlatformSupported(preset.channel);
    if (!local) {
      const online = preset.remote?.online === true;
      preset.platformSupported = online;
      preset.engineReady = online;
      preset.weightsReady = online;
      preset.usable = online;
      continue;
    }
    if (preset.channel === "online") {
      preset.engineReady = true;
      preset.weightsReady = true;
      preset.usable = true;
      continue;
    }
    const engineReady = engineInstalled(preset.channel);
    if (preset.platformSupported !== true) {
      preset.engineReady = false;
      preset.weightsReady = false;
      preset.usable = false;
      continue;
    }
    if (preset.onDemand === true) {
      const ready = ryzenById.get(preset.id)?.installed === true;
      preset.engineReady = engineReady;
      preset.weightsReady = ready;
      preset.usable = engineReady && ready;
      continue;
    }
    const entry = byId.get(preset.id);
    preset.engineReady = engineReady;
    preset.weightsReady = entry?.ready === true;
    preset.usable = engineReady && entry?.ready === true;
  }
  return view;
}
