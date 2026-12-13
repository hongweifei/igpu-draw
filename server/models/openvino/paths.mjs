// OpenVINO IR 模型目录与校验。
//
// 路径只依赖模型根目录；预设目录、下载任务与推理后端都从这里读取，
// 避免后端反向依赖完整预设目录。

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "../../core/paths.mjs";

export function openvinoModelRoot() {
  return path.join(MODEL_DIR, "openvino");
}

export function isOpenvinoModelDirectory(directory) {
  if (existsSync(path.join(directory, "model_index.json"))) {
    return true;
  }
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".xml"));
}

export function openvinoModelReady(relative) {
  if (typeof relative !== "string" || relative === "" || relative.includes("..") || path.isAbsolute(relative)) {
    return false;
  }
  return isOpenvinoModelDirectory(path.join(openvinoModelRoot(), relative));
}

export function openvinoModelPath(relative) {
  if (typeof relative !== "string" || relative === "" || relative.includes("..") || path.isAbsolute(relative)) {
    throw new Error("OpenVINO 模型路径不合法");
  }
  return path.join(openvinoModelRoot(), relative);
}
