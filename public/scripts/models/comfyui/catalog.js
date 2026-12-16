// ComfyUI 目录行、筛选与类型汇总。
import { isAdmin } from "../../core/session.js";
import { create, makeButton } from "../../core/ui.js";
import { formatBytes } from "../../core/format.js";
import { badge } from "../shared.js";

import { modelState } from "../state.js";
import {
  activeTask,
  deleteEntry,
  installCatalog,
  openDownloads,
  requestCatalog,
  requested,
  taskActions,
  taskKind,
  taskLabel,
  taskSummary,
} from "./tasks.js";

function buildCatalogRow(entry) {

  const row = create("div", "resource-file");
  const copy = create("div", "resource-file-copy");
  const title = create("div", "resource-lora-head");
  title.append(create("strong", "", entry.name));
  title.append(badge(entry.typeLabel, "channel"));
  if (entry.origin === "nunchaku") {
    title.append(badge("Nunchaku", "channel"));
  }
  if ((entry.templates ?? []).length > 0) {
    title.append(badge(
      entry.origin === "template" ? "工作流模板" : "模板",
      "used",
      (entry.templates ?? []).join("、"),
    ));
  }
  if (entry.installed) {
    title.append(badge("已安装", "ready"));
  } else if (entry.task !== null && entry.task !== undefined) {
    title.append(badge(taskLabel(entry.task), taskKind(entry.task)));
  }
  copy.append(title);
  copy.append(create("code", "resource-path", entry.relative));
  const size = entry.size === ""
    ? (entry.bytes > 0 ? formatBytes(entry.bytes) : "")
    : entry.size;
  const meta = [
    entry.base === "" ? "未标注基础模型" : entry.base,
    size,
    entry.installedLabel,
  ].filter((value) => value !== "");
  copy.append(create("span", "resource-meta", meta.join(" · ")));
  if (entry.description !== "") {
    copy.append(create("p", "model-card-note comfy-model-description", entry.description));
  }
  if (entry.task !== null && entry.task !== undefined) {
    copy.append(create("span", "model-card-progress", taskSummary(entry.task)));
    if (entry.task.error) {
      copy.append(create("span", "model-card-error", entry.task.error));
    }
  }
  if (entry.reference !== "") {
    const link = create("a", "resource-link", "参考页面");
    link.href = entry.reference;
    link.target = "_blank";
    link.rel = "noreferrer";
    copy.append(link);
  }
  row.append(copy);

  const actions = create("div", "resource-row-actions");
  for (const action of taskActions(entry.task)) {
    actions.append(action);
  }
  if (entry.installed) {
    if (isAdmin() && entry.deletable) {
      actions.append(makeButton("删除", "ghost tiny danger-text", (event) => {
        void deleteEntry(event.currentTarget, entry);
      }));
    }
  } else if (activeTask(entry)) {
    if (isAdmin()) {
      actions.append(makeButton("下载管理器", "ghost tiny", openDownloads));
    }
  } else if (isAdmin()) {
    const button = makeButton("下载", "primary tiny", (event) => {
      void installCatalog(event.currentTarget, entry);
    });
    actions.append(button);
  } else {
    const button = makeButton(
      requested.has(`model:${entry.id}`) ? "已提交申请" : "申请下载",
      "ghost tiny",
      (event) => {
        void requestCatalog(event.currentTarget, entry);
      },
    );
    button.disabled = requested.has(`model:${entry.id}`);
    actions.append(button);
  }
  if (actions.children.length > 0) {
    row.append(actions);
  }
  return row;
}

export function filterEntries(entries) {
  const query = modelState.comfyQuery.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (modelState.comfyInstalledOnly && !entry.installed) {
      return false;
    }
    if (modelState.comfyType !== "" && entry.typeLabel !== modelState.comfyType) {
      return false;
    }
    if (query === "") {
      return true;
    }
    return [entry.name, entry.base, entry.relative, entry.description, entry.typeLabel]
      .some((value) => value.toLocaleLowerCase().includes(query));
  });
}

export function buildCatalogList(entries) {
  const list = create("div", "resource-file-list");
  if (entries.length === 0) {
    list.append(create("p", "resource-empty", "当前筛选没有模型。"));
    return list;
  }
  for (const entry of entries) {
    list.append(buildCatalogRow(entry));
  }
  return list;
}

export function typeOptions(entries) {
  const types = new Map();
  for (const entry of entries) {
    types.set(entry.typeLabel, (types.get(entry.typeLabel) ?? 0) + 1);
  }
  return [...types.entries()]
    .sort((left, right) => left[0].localeCompare(right[0], "zh-Hans-CN"))
    .map(([label, count]) => ({ type: label, label, count }));
}
