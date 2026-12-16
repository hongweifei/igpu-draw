// 项目根目录：被 .env 读取与文件系统布局共同引用。
//
// 单独成模块是为了让 core/env.mjs 在不触发 core/paths.mjs 读取环境变量的
// 前提下取得项目根目录。

import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
