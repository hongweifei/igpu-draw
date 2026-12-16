// 环境文件：读取项目根目录 .env，并覆盖启动脚本设置的默认值。
//
// 支持空行、# 注释、export 前缀与单双引号；不展开变量引用。

import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./root.mjs";
import { unquote } from "./util.mjs";

export function loadEnv(file = path.join(ROOT, ".env")) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) {
      continue;
    }
    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const index = normalized.indexOf("=");
    if (index <= 0) {
      continue;
    }
    const key = normalized.slice(0, index).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }
    process.env[key] = unquote(normalized.slice(index + 1).trim());
  }
}
