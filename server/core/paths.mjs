// iGPU Draw 的文件系统布局。
//
// 项目根目录、静态资源、工作流模板与模型目录在这里解析一次，
// 其余模块按需引用；引擎的安装位置由 engines/registry.mjs 解析。

import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
export const PUBLIC_DIR = path.join(ROOT, "public");
export const WORKFLOW_DIR = path.join(ROOT, "server", "workflows");
export const CONFIG_DIR = process.env.IGPU_DRAW_CONFIG ?? path.join(ROOT, "config");
export const USER_WORKFLOW_DIR = path.join(CONFIG_DIR, "workflows");
export const CUSTOM_MODELS_FILE = path.join(CONFIG_DIR, "models.json");
export const PORT = Number(process.env.PORT ?? 8765);

export const ENGINES_DIR = process.env.IGPU_DRAW_ENGINES ?? path.join(ROOT, "engines");
export const MODEL_DIR = path.normalize(process.env.MODEL_DIR ?? path.join(ROOT, "..", "models"));
export const LORA_DIR = path.join(MODEL_DIR, "loras");
export const RESULTS_DIR = process.env.IGPU_DRAW_RESULTS ?? path.join(ROOT, "results");