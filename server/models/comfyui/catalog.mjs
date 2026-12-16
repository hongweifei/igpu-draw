// ComfyUI 模型库：合并 ComfyUI Manager 目录、工作流模板依赖与 Nunchaku 目录。
//
// 目录条目按 Manager 给出的保存目录写入 ComfyUI 的模型搜索路径，下载、暂停、
// 重试与进度仍由统一下载管理器负责。LoRA 条目交给 LoRA 管理。

import { findModelInRoot } from "../roots.mjs";
import { nunchakuCatalog } from "../nunchaku-catalog.mjs";
import { comfyuiHomeForRoot, insideRoot } from "./paths.mjs";
import { managerEntries, readManagerSource } from "./source.mjs";
import { readTemplateSource, templateEntries } from "./templates.mjs";

export function catalogFor(root) {
  const home = comfyuiHomeForRoot(root);
  const source = home === null ? null : readManagerSource(home);
  const manager = managerEntries(root, source);
  const entries = manager.entries;
  const managerCount = entries.length;
  const templateSource = home === null ? null : readTemplateSource(home);
  const byKey = new Map(entries.map((entry) => [`${entry.relative}\u0000${entry.url}`, entry]));
  if (templateSource !== null) {
    for (const item of templateEntries(root, templateSource)) {
      const { key, ...entry } = item;
      const existing = byKey.get(key);
      if (existing !== undefined) {
        existing.templates = [...new Set([...existing.templates, ...entry.templates])];
        continue;
      }
      byKey.set(key, entry);
      entries.push(entry);
    }
  }
  let nunchakuCount = 0;
  const existingRelatives = new Set(entries.map((entry) => entry.relative));
  for (const item of nunchakuCatalog()) {
    if (existingRelatives.has(item.relative)) {
      continue;
    }
    existingRelatives.add(item.relative);
    const found = findModelInRoot(root, item.relative);
    entries.push({
      ...item,
      installed: found !== null,
      installedPath: found?.file ?? "",
      installedLabel: found?.label ?? "",
      deletable: found !== null && insideRoot(root.directory, found.file),
    });
    nunchakuCount += 1;
  }
  entries.sort((left, right) => (
    Number(right.installed) - Number(left.installed)
    || left.typeLabel.localeCompare(right.typeLabel, "zh-Hans-CN")
    || left.name.localeCompare(right.name, "zh-Hans-CN")
  ));
  return {
    entries,
    manager: {
      available: source !== null,
      source: "ComfyUI Manager",
      updatedAt: source?.updatedAt ?? 0,
      total: source?.models.length ?? 0,
      catalogCount: managerCount,
      templateCount: templateSource?.models.length ?? 0,
      templateFiles: templateSource?.templateCount ?? 0,
      nunchakuCount,
      totalCount: entries.length,
      skippedLoras: manager.skipped.lora,
      skippedOthers: manager.skipped.snapshot + manager.skipped.unsupported + manager.skipped.path,
    },
  };
}

export function comfyuiCatalogEntry(root, id) {
  if (typeof id !== "string" || id === "") {
    return null;
  }
  return catalogFor(root).entries.find((item) => item.id === id) ?? null;
}
