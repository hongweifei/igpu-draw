// ComfyUI 模型下载：把目录条目接入统一下载管理器。

import { rootById } from "../roots.mjs";
import { installUrlModel } from "../install.mjs";
import { comfyuiCatalogEntry } from "./catalog.mjs";
import { activeTask, downloadUrls, taskMap } from "./tasks.mjs";

export function comfyuiDownloadTarget(input = {}) {
  let root;
  try {
    root = rootById("comfyui");
  } catch {
    return null;
  }
  const entry = comfyuiCatalogEntry(root, input.id);
  if (entry === null) {
    return null;
  }
  return {
    kind: "model",
    id: entry.id,
    title: `ComfyUI 模型 · ${entry.name}`,
    detail: `${entry.typeLabel} · ${entry.relative}`,
  };
}

export function installComfyuiModel(input = {}) {
  const root = rootById("comfyui");
  const tasks = taskMap();
  const id = typeof input.id === "string" ? input.id : "";
  if (id === "") {
    throw new Error("缺少 ComfyUI 模型标识");
  }
  const entry = comfyuiCatalogEntry(root, id);
  if (entry === null) {
    throw new Error("未知的 ComfyUI 模型");
  }
  if (entry.installed) {
    throw new Error(`模型已安装：${entry.relative}`);
  }
  const active = activeTask(tasks, entry.relative);
  if (active !== null) {
    return { tasks: [active] };
  }
  const urls = downloadUrls(entry.url);
  const task = installUrlModel({
    root: "comfyui",
    path: entry.relative,
    urls,
    allowLora: entry.relative.startsWith("loras/"),
    label: `ComfyUI 模型 · ${entry.name}`,
    source: entry.originLabel,
    meta: {
      comfyuiId: entry.id,
      comfyuiType: entry.type,
      comfyuiBase: entry.base,
    },
  });
  return { tasks: [task] };
}
