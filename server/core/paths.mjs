// iGPU Draw 的文件系统布局。
//
// 项目根目录、静态资源、工作流模板、数据目录与模型目录在这里解析一次，
// 其余模块按需引用；引擎的安装位置由 engines/registry.mjs 解析。

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome } from "./platform.mjs";

export const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
export const PUBLIC_DIR = path.join(ROOT, "public");
export const WORKFLOW_DIR = path.join(ROOT, "server", "workflows");
export const PORT = Number(process.env.PORT ?? 8765);
export const HOST = process.env.HOST?.trim() || "127.0.0.1";

// 运行时数据统一放在数据目录：数据库、生成结果、临时文件与外部配方缓存。
export const DATA_DIR = path.resolve(expandHome(process.env.IGPU_DRAW_DATA ?? path.join(ROOT, "data")));
export const DB_PATH = path.join(DATA_DIR, "igpu-draw.sqlite");
export const RESULTS_DIR = path.join(DATA_DIR, "results");
export const TMP_DIR = path.join(DATA_DIR, "tmp");
export const THENOISE_RECIPES_DIR = path.join(DATA_DIR, "thenoise-recipes");
export const RYZENAI_CA_PATH = path.join(DATA_DIR, "ryzenai-ca.pem");

// 模型与 LoRA 目录由设置中心管理；分发包使用包内 models，源码使用项目同级的 models。
const PACKAGE_MODELS = path.join(ROOT, "models");
const DEFAULT_MODEL_ROOT = existsSync(PACKAGE_MODELS)
  ? PACKAGE_MODELS
  : path.resolve(expandHome(path.join(ROOT, "..", "models")));
export const DEFAULT_MODEL_DIRS = [DEFAULT_MODEL_ROOT];
export const DEFAULT_LORA_DIRS = [path.join(DEFAULT_MODEL_ROOT, "loras")];
export let MODEL_DIRS = DEFAULT_MODEL_DIRS;
export let MODEL_DIR = MODEL_DIRS[0];
export let LORA_DIRS = DEFAULT_LORA_DIRS;
export let LORA_DIR = LORA_DIRS[0];
let directoryRevision = 0;

// 设置中心保存目录后立即替换这些绑定；所有调用方按需读取，无需重启服务。
export function setModelDirectories(directories) {
  if (directories.length === 0) {
    throw new Error("至少需要一个模型目录");
  }
  MODEL_DIRS = [...directories];
  MODEL_DIR = MODEL_DIRS[0];
  directoryRevision += 1;
}

export function setLoraDirectories(directories) {
  if (directories.length === 0) {
    throw new Error("至少需要一个 LoRA 目录");
  }
  LORA_DIRS = [...directories];
  LORA_DIR = LORA_DIRS[0];
  directoryRevision += 1;
}

export function currentDirectoryRevision() {
  return directoryRevision;
}
