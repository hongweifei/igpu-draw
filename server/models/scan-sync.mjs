// 模型目录的同步文件扫描：跟随符号链接、按真实路径防循环、跳过隐藏项。
//
// 资源索引使用异步扫描并写入数据库；这里的同步版本供启动时构建的小型索引
// 使用（ComfyUI 检查点发现、TheNoise 本地模型文件名映射）。两处共用同一套
// 平台无关规则，避免符号链接在 Linux 上被漏掉。

import { readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

// visit 收到 { name, relative, absolute }；extensions 为小写扩展名集合。
export function walkModelFiles(directory, { maxDepth = Infinity, extensions = null } = {}, visit) {
  const visited = new Set();

  const walk = (current, prefix, depth) => {
    let real;
    try {
      real = realpathSync(current);
    } catch {
      return;
    }
    if (visited.has(real)) {
      return;
    }
    visited.add(real);

    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const absolute = path.join(current, entry.name);
      let isDirectory = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const info = statSync(absolute);
          isDirectory = info.isDirectory();
          isFile = info.isFile();
        } catch {
          // 断开的符号链接直接跳过。
          continue;
        }
      }
      if (isDirectory) {
        if (depth < maxDepth) {
          walk(absolute, relative, depth + 1);
        }
        continue;
      }
      if (!isFile) {
        continue;
      }
      if (extensions !== null && !extensions.has(path.extname(entry.name).toLowerCase())) {
        continue;
      }
      visit({ name: entry.name, relative, absolute });
    }
  };

  walk(directory, "", 0);
}
