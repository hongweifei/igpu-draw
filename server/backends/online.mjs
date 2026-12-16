// 在线模型通道：把目录里的在线图片或视频模型接到统一生成作业。
//
// 生成结果仍然交给作业与结果存储，和本地推理通道保持同一结构。

import { sniffImageMime } from "../core/media.mjs";
import { generateOnlineModel } from "../generation/online.mjs";

export const channel = "online";

function imageMime(base64) {
  return sniffImageMime(Buffer.from(base64, "base64")) || "image/png";
}

export async function generate(preset, options, context) {
  const media = Array.isArray(options.references)
    ? options.references.map((data) => ({ mime: imageMime(data), data }))
    : [];
  context.progress({
    stage: "generating",
    total: 1,
    completed: 0,
    detail: `在线${preset.online.output === "video" ? "视频" : "图片"}生成`,
  });
  const result = await generateOnlineModel({
    onlineModelId: preset.online.modelId,
    output: preset.online.output,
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
  throw new Error("在线模型无需装载");
}

export function stop() {
}

export async function unload() {
}
