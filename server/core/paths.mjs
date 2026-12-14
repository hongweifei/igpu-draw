// iGPU Draw 的文件系统布局。
//
// 项目根目录、静态资源、工作流模板、数据目录与模型目录在这里解析一次，
// 其余模块按需引用；引擎的安装位置由 engines/registry.mjs 解析。

import path from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome } from "./platform.mjs";

export const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
export const PUBLIC_DIR = path.join(ROOT, "public");
export const WORKFLOW_DIR = path.join(ROOT, "server", "workflows");
export const PORT = Number(process.env.PORT ?? 8765);
export const HOST = process.env.HOST?.trim() || process.env.IGPU_DRAW_HOST?.trim() || "127.0.0.1";

// 运行时数据统一放在数据目录：数据库、生成结果、临时文件与外部配方缓存。
export const DATA_DIR = path.resolve(expandHome(process.env.IGPU_DRAW_DATA ?? path.join(ROOT, "data")));
export const DB_PATH = path.join(DATA_DIR, "igpu-draw.sqlite");
export const RESULTS_DIR = path.join(DATA_DIR, "results");
export const TMP_DIR = path.join(DATA_DIR, "tmp");
export const THENOISE_RECIPES_DIR = path.join(DATA_DIR, "thenoise-recipes");
export const RYZENAI_MODELS_DIR = path.resolve(
  expandHome(process.env.IGPU_DRAW_RYZENAI_MODELS ?? path.join(DATA_DIR, "ryzenai-models")),
);
export const RYZENAI_CA_PATH = path.join(DATA_DIR, "ryzenai-ca.pem");

// 引擎目录同样接受绝对路径、相对路径与 ~ 开头的家目录写法。
export const ENGINES_DIR = path.resolve(expandHome(process.env.IGPU_DRAW_ENGINES ?? path.join(ROOT, "engines")));

// MODEL_DIR 接受绝对路径、相对路径（相对启动目录）与 ~ 开头的家目录写法。
function resolveModelDir() {
  const configured = process.env.MODEL_DIR?.trim();
  const value = configured === undefined || configured === "" ? path.join(ROOT, "..", "models") : configured;
  return path.resolve(expandHome(value));
}

export const MODEL_DIR = resolveModelDir();
export const LORA_DIR = path.join(MODEL_DIR, "loras");
