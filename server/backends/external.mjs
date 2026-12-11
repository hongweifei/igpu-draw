// 外部模型通道：把目录里的外部图片或视频模型接到统一生成作业。
//
// 生成结果仍然交给作业与结果存储，和本地推理通道保持同一结构。

import { generateExternalModel } from "../generation/external.mjs";

export const channel = "external";

function imageMime(base64) {
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return "image/png";
}

export async function generate(preset, options, context) {
  const media = Array.isArray(options.references)
    ? options.references.map((data) => ({ mime: imageMime(data), data }))
    : [];
  context.progress({
    stage: "generating",
    total: 1,
    completed: 0,
    detail: `外部${preset.external.output === "video" ? "视频" : "图片"}生成`,
  });
  const result = await generateExternalModel({
    externalModelId: preset.external.modelId,
    output: preset.external.output,
    prompt: options.prompt,
    width: options.width,
    height: options.height,
    media,
  });
  if (context.cancelled) {
    throw new Error("作业已取消");
  }
  context.progress({ completed: 1 });
  if (result.output === "video") {
    return { images: [], videos: [{ mime: result.mime, data: result.data }] };
  }
  return { images: [result.data], videos: [] };
}

export async function load() {
  throw new Error("外部模型无需装载");
}

export function stop() {
}

export async function unload() {
}
