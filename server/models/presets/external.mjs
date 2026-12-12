// 外部图片与视频模型的预设。

import { externalModelsView } from "../external.mjs";

const EXTERNAL_OUTPUT_LABELS = { image: "图片", video: "视频" };

export function externalGenerationPresets() {
  return externalModelsView().models
    .filter((model) => model.input.includes("text") && (model.output.includes("image") || model.output.includes("video")))
    .map((model) => {
      const output = model.output.includes("image") ? "image" : "video";
      const referenceLimit = model.input.includes("image") ? 1 : 0;
      const inputs = [model.input.includes("text") ? "文本" : "", model.input.includes("image") ? "图片" : ""]
        .filter((item) => item !== "")
        .join("、");
      return {
        id: `external:${model.id}`,
        label: `${model.label}（${model.providerName}）`,
        note: `外部${EXTERNAL_OUTPUT_LABELS[output]} · 输入 ${inputs}`,
        recipe: "external",
        modelId: `external:${model.providerId}`,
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
        channel: "external",
        siteBaseModels: [],
        config: { referenceLimit },
        external: {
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
