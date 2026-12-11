import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { catalogView } from "../models/catalog.mjs";
import { runtimeStatus } from "../backends/status.mjs";
import { weightModels } from "../engines/weights.mjs";

// NPU 运行方式需要单独准备权重；把权重状态一并交给选择器，避免用户装载后才发现缺失。
function withWeights(view) {
  const weights = weightModels();
  const readyModels = new Set(
    weights.filter((entry) => entry.ready).flatMap((entry) => entry.models),
  );
  for (const preset of view.presets) {
    if (preset.channel !== "npu") {
      continue;
    }
    const models = [preset.npu?.model, preset.npu?.editModel]
      .filter((model) => typeof model === "string" && model !== "");
    preset.weightsReady = models.length > 0 && models.every((model) => readyModels.has(model));
  }
  return view;
}

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/catalog$/,
    handle: () => withWeights(catalogView(sdPaths())),
  },
  {
    method: "GET",
    pattern: /^\/api\/status$/,
    handle: () => runtimeStatus(),
  },
];
