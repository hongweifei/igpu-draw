// 在线图片与视频模型的预设。

import { onlineModelsView } from "../online.mjs";

const ONLINE_OUTPUT_LABELS = { image: "图片", video: "视频" };

export function onlineGenerationPresets() {
  return onlineModelsView().models
    .filter((model) => model.input.includes("text") && (model.output.includes("image") || model.output.includes("video")))
    .map((model) => {
      const output = model.output.includes("image") ? "image" : "video";
      const configuredReferenceLimit = Number.isInteger(model.referenceLimit) ? model.referenceLimit : 1;
      const referenceLimit = model.input.includes("image")
        ? output === "video" ? Math.min(1, configuredReferenceLimit) : configuredReferenceLimit
        : 0;
      const inputs = [model.input.includes("text") ? "文本" : "", model.input.includes("image") ? "图片" : ""]
        .filter((item) => item !== "")
        .join("、");
      return {
        id: `online:${model.id}`,
        label: `${model.label}（${model.providerName}）`,
        note: `在线${ONLINE_OUTPUT_LABELS[output]} · 输入 ${inputs}`,
        recipe: "online",
        modelId: `online:${model.providerId}`,
        family: model.providerName,
        modelLabel: model.providerName,
        promptStyle: "natural",
        steps: 1,
        cfgScale: 1,
        width: 1024,
        height: 1024,
        sizeMultiple: 64,
        maxSize: 4096,
        stepsOptions: [1],
        channel: "online",
        siteBaseModels: [],
        config: { referenceLimit },
        online: {
          modelId: model.id,
          output,
          providerId: model.providerId,
          providerName: model.providerName,
        },
        fixedBatch: true,
        weightsReady: true,
      };
    });
}
