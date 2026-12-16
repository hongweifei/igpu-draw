// ComfyUI 模型库视图：合并目录条目与统一下载任务状态。

import { rootById } from "../roots.mjs";
import { catalogFor } from "./catalog.mjs";
import { taskMap, taskView } from "./tasks.mjs";

function rootView(root) {
  return {
    id: root.id,
    label: root.label,
    directory: root.directory,
    available: root.available,
    primaryExists: root.primaryExists,
    extraPaths: root.extraPaths,
  };
}

export function comfyuiModelView() {
  let root;
  try {
    root = rootById("comfyui");
  } catch {
    return {
      root: null,
      manager: {
        available: false,
        source: "ComfyUI Manager",
        updatedAt: 0,
        total: 0,
        catalogCount: 0,
        templateCount: 0,
        templateFiles: 0,
        totalCount: 0,
        skippedLoras: 0,
        skippedOthers: 0,
      },
      entries: [],
      error: "没有找到 ComfyUI 模型目录，请先安装或配置 ComfyUI",
    };
  }
  const tasks = taskMap();
  const catalog = catalogFor(root);
  return {
    root: rootView(root),
    manager: catalog.manager,
    entries: catalog.entries.map(({ url, ...entry }) => ({
      ...entry,
      task: entry.installed ? null : taskView(tasks.get(`model:comfyui:${entry.relative}`)),
    })),
  };
}
