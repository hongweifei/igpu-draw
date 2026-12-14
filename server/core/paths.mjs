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

// MODEL_DIRS 使用系统路径分隔符配置多个模型根目录；第一项是主目录，安装与下载写入这里。
// MODEL_DIR 保留为单目录写法，MODEL_DIRS 存在时优先使用 MODEL_DIRS。
function resolveModelDirs() {
  const configuredDirs = process.env.MODEL_DIRS?.trim();
  const configuredDir = process.env.MODEL_DIR?.trim();
  const values = configuredDirs === undefined || configuredDirs === ""
    ? [configuredDir === undefined || configuredDir === "" ? path.join(ROOT, "..", "models") : configuredDir]
    : configuredDirs.split(path.delimiter);
  const directories = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed === "") {
      continue;
    }
    const directory = path.resolve(expandHome(trimmed));
    if (!directories.includes(directory)) {
      directories.push(directory);
    }
  }
  return directories.length === 0
    ? [path.resolve(expandHome(path.join(ROOT, "..", "models")))]
    : directories;
}

export const DEFAULT_MODEL_DIRS = resolveModelDirs();

// LORA_DIRS 默认来自每个模型根目录下的 loras；也可以用同名变量单独配置。
// 第一项是主目录，导入与下载写入这里，其余目录只参与扫描与读取。
function resolveLoraDirs(modelDirectories) {
  const configured = process.env.LORA_DIRS?.trim();
  const values = configured === undefined || configured === ""
    ? modelDirectories.map((directory) => path.join(directory, "loras"))
    : configured.split(path.delimiter);
  const directories = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed === "") {
      continue;
    }
    const directory = path.resolve(expandHome(trimmed));
    if (!directories.includes(directory)) {
      directories.push(directory);
    }
  }
  return directories.length === 0 ? [path.join(modelDirectories[0], "loras")] : directories;
}

export const DEFAULT_LORA_DIRS = resolveLoraDirs(DEFAULT_MODEL_DIRS);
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
