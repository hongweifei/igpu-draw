import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { runtimeStatus } from "../backends/status.mjs";
import { runtimeCompatible as thenoiseCompatible } from "../backends/thenoise.mjs";
import { engineCompatible, findEngine, locateEngine } from "../engines/registry.mjs";
import { catalogView } from "../models/catalog.mjs";
import { modelView } from "../models/inventory.mjs";
import { ryzenAiModelView } from "../models/ryzenai.mjs";
import { get } from "./define.mjs";

const ENGINE_BY_CHANNEL = {
  thenoise: "thenoise",
  comfyui: "comfyui",
  openvino: "openvino",
  "sd-cpp": "sd-cpp",
  npu: "vigenflow",
  ryzenai: "ryzenai",
};

// 选择器只展示当前机器能直接运行的运行方式；模型管理仍展示全部依赖状态。
// 在线模型与按需模型不需要本地权重，其余运行方式按模型清单的就绪状态判断。
async function withReadiness(view) {
  const inventory = await modelView();
  const byId = new Map(inventory.presets.map((preset) => [preset.id, preset]));
  const ryzenById = new Map(ryzenAiModelView().items.map((item) => [item.id, item]));
  const installed = new Map();
  const engineInstalled = (channel) => {
    const engineId = ENGINE_BY_CHANNEL[channel];
    if (engineId === undefined) {
      return true;
    }
    if (!installed.has(engineId)) {
      const engine = findEngine(engineId);
      installed.set(engineId, engine !== null && engineCompatible(engine) && locateEngine(engine) !== null
        && (engineId !== "thenoise" || thenoiseCompatible()));
    }
    return installed.get(engineId);
  };
  for (const preset of view.presets) {
    if (preset.channel === "online") {
      preset.engineReady = true;
      preset.weightsReady = true;
      preset.usable = true;
      continue;
    }
    const engineReady = engineInstalled(preset.channel);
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

export const routes = [
  get(/^\/api\/catalog$/, async () => withReadiness(catalogView(sdPaths()))),
  get(/^\/api\/status$/, () => runtimeStatus()),
];
