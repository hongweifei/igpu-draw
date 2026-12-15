// ComfyUI 模型库：浏览 ComfyUI Manager 目录、安装组合模型并查看下载状态。
//
// 目录与文件状态来自服务端；下载进入统一下载管理器，成员可以提交下载申请。
// 搜索、类型筛选与已安装筛选只更新本地列表，不触发整个模型页重新渲染。

import { postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { submitDownloadRequest } from "../core/requests.js";
import { isAdmin } from "../core/session.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { openEnginePanel } from "../engines/index.js";
import { buildModelCard } from "./card.js";
import { badge, formatBytes, sectionHeader, sectionTitle, statusText } from "./shared.js";
import { modelState } from "./state.js";

const TASK_LABELS = {
  queued: "排队中",
  running: "下载中",
  paused: "已暂停",
  completed: "已完成",
  failed: "下载失败",
  cancelled: "已取消",
};

const TASK_ACTIVE = new Set(["queued", "running", "paused"]);
const requested = new Set();

function refreshModels() {
  document.dispatchEvent(new CustomEvent("model-base-stale"));
}

function taskLabel(task) {
  if (task === null || task === undefined) {
    return "";
  }
  const label = TASK_LABELS[task.status] ?? task.status;
  if (TASK_ACTIVE.has(task.status) && Number.isFinite(task.percent)) {
    return `${label} ${Math.round(task.percent)}%`;
  }
  return label;
}

function taskSummary(task) {
  const parts = [taskLabel(task)];
  if (Number(task.speed) > 0) {
    parts.push(`${formatBytes(task.speed)}/秒`);
  }
  if (Number.isFinite(task.etaSeconds) && task.etaSeconds > 0) {
    parts.push(`剩余 ${Math.ceil(task.etaSeconds)} 秒`);
  }
  return parts.filter((value) => value !== "").join(" · ");
}

function taskKind(task) {
  if (task === null || task === undefined) {
    return "";
  }
  if (task.status === "failed" || task.status === "cancelled") {
    return "missing";
  }
  if (task.status === "completed") {
    return "ready";
  }
  return "pending";
}

function activeTask(entry) {
  return entry.task !== null && entry.task !== undefined && TASK_ACTIVE.has(entry.task.status);
}

function openDownloads() {
  document.dispatchEvent(new CustomEvent("open-downloads"));
}

function openComfyDirectory() {
  return postJson("/api/models/open", { root: "comfyui" }).then((result) => {
    statusText(`已在文件管理器中打开：${result.directory ?? "ComfyUI 模型目录"}`);
  });
}

function setComfyPath() {
  document.dispatchEvent(new CustomEvent("model-manager-close"));
  void openEnginePanel();
}

function showRequestError(error) {
  statusText(`下载申请失败：${error.message}`);
  setStatus("下载申请失败", error.message);
  showToast("下载申请失败", { detail: error.message, kind: "error" });
}

async function requestCatalog(button, entry) {
  button.disabled = true;
  try {
    await submitDownloadRequest({
      kind: "model",
      action: "comfyui",
      payload: { id: entry.id },
    });
    requested.add(`model:${entry.id}`);
    button.textContent = "已提交申请";
    statusText(`下载申请已提交：${entry.name}`);
    setStatus("ComfyUI 模型下载申请已提交", entry.name);
  } catch (error) {
    if (error.message.includes("已经有人提交") || error.message.includes("已经提交过")) {
      requested.add(`model:${entry.id}`);
      button.textContent = "已提交申请";
      statusText(error.message);
      return;
    }
    button.disabled = false;
    showRequestError(error);
  }
}

async function requestPackage(button, definition) {
  button.disabled = true;
  try {
    await submitDownloadRequest({
      kind: "model",
      action: "comfyui",
      payload: { packageId: definition.id },
    });
    requested.add(`package:${definition.id}`);
    button.textContent = "已提交申请";
    statusText(`安装申请已提交：${definition.name}`);
    setStatus("ComfyUI 组合模型安装申请已提交", definition.name);
  } catch (error) {
    if (error.message.includes("已经有人提交") || error.message.includes("已经提交过")) {
      requested.add(`package:${definition.id}`);
      button.textContent = "已提交申请";
      statusText(error.message);
      return;
    }
    button.disabled = false;
    showRequestError(error);
  }
}

async function installCatalog(button, entry) {
  button.disabled = true;
  button.textContent = "正在加入…";
  try {
    const result = await postJson("/api/models/comfyui/install", { id: entry.id });
    const tasks = Array.isArray(result.tasks) ? result.tasks : [];
    statusText(
      tasks.length > 1
        ? `已加入 ${tasks.length} 个下载任务：${entry.name}`
        : `已加入下载管理器：${entry.name}`,
    );
    setStatus("ComfyUI 模型已加入下载管理器", entry.name);
    refreshModels();
  } catch (error) {
    button.disabled = false;
    button.textContent = "下载";
    statusText(`下载启动失败：${error.message}`);
    setStatus("ComfyUI 模型下载启动失败", error.message);
    showToast("ComfyUI 模型下载启动失败", { detail: error.message, kind: "error" });
  }
}

async function installPackage(button, definition, missing) {
  button.disabled = true;
  button.textContent = "正在加入…";
  try {
    const result = await postJson("/api/models/comfyui/install", { packageId: definition.id });
    const tasks = Array.isArray(result.tasks) ? result.tasks : [];
    statusText(`安装任务已加入下载管理器：${definition.name} · ${missing} 个组件`);
    setStatus("ComfyUI 组合模型正在下载", definition.name);
    if (tasks.length === 0) {
      refreshModels();
      return;
    }
    refreshModels();
  } catch (error) {
    button.disabled = false;
    button.textContent = missing > 0 ? `安装缺失组件（${missing}）` : "安装";
    statusText(`安装启动失败：${error.message}`);
    setStatus("ComfyUI 组合模型安装失败", error.message);
    showToast("ComfyUI 组合模型安装失败", { detail: error.message, kind: "error" });
  }
}

async function deleteEntry(button, entry) {
  const confirmed = window.confirm(
    `删除 ComfyUI 模型文件？\n\n${entry.name}\n${entry.relative}\n\n只删除 ComfyUI 模型目录中的文件，下载管理器历史不会删除。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  try {
    await postJson("/api/models/delete", { root: "comfyui", path: entry.relative });
    statusText(`已删除：${entry.name}`);
    setStatus("ComfyUI 模型已删除", entry.name);
    refreshModels();
  } catch (error) {
    button.disabled = false;
    statusText(`删除失败：${error.message}`);
    setStatus("ComfyUI 模型删除失败", error.message);
  }
}

async function taskAction(button, task, action) {
  button.disabled = true;
  try {
    await postJson(`/api/downloads/${encodeURIComponent(task.id)}/${action}`, {});
    statusText(action === "pause" ? "下载已暂停" : "下载已继续");
    refreshModels();
  } catch (error) {
    button.disabled = false;
    statusText(`下载操作失败：${error.message}`);
  }
}

function taskActions(task) {
  if (!isAdmin() || task === null || task === undefined) {
    return [];
  }
  const actions = [];
  if (task.canPause === true) {
    actions.push(makeButton("暂停", "ghost tiny", (event) => {
      void taskAction(event.currentTarget, task, "pause");
    }));
  }
  if (task.canResume === true) {
    actions.push(makeButton("继续", "ghost tiny", (event) => {
      void taskAction(event.currentTarget, task, "resume");
    }));
  }
  return actions;
}

function buildCatalogRow(entry) {
  const row = create("div", "resource-file");
  const copy = create("div", "resource-file-copy");
  const title = create("div", "resource-lora-head");
  title.append(create("strong", "", entry.name));
  title.append(badge(entry.typeLabel, "channel"));
  if (entry.installed) {
    title.append(badge("已安装", "ready"));
  } else if (entry.task !== null && entry.task !== undefined) {
    title.append(badge(taskLabel(entry.task), taskKind(entry.task)));
  }
  copy.append(title);
  copy.append(create("code", "resource-path", entry.relative));
  const meta = [
    entry.base === "" ? "未标注基础模型" : entry.base,
    entry.size === "" ? formatBytes(entry.bytes) : entry.size,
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

function buildPackageCard(definition) {
  const missing = definition.components.filter((component) => !component.installed);
  const active = definition.components
    .map((component) => component.task)
    .filter((task) => task !== null && task !== undefined && TASK_ACTIVE.has(task.status));
  const failed = definition.components
    .map((component) => component.task)
    .find((task) => task !== null && task !== undefined && task.status === "failed");
  const details = definition.components.map((component) => {
    const row = create("div", "model-card-requirement");
    const info = create("div", "model-card-requirement-info");
    info.append(create("span", "model-card-requirement-role", component.label));
    info.append(create("code", "resource-path", component.relative));
    row.append(info);
    if (component.installed) {
      row.append(badge("已安装", "ready"));
    } else if (component.task !== null && component.task !== undefined) {
      row.append(badge(taskLabel(component.task), taskKind(component.task)));
    } else {
      row.append(badge("缺失", "missing"));
    }
    return row;
  });
  const actions = [];
  if (missing.length === 0) {
    // 已全部安装，保留卡片用于查看组件位置。
  } else if (isAdmin()) {
    const label = active.length > 0
      ? "正在下载…"
      : failed !== undefined
        ? `重新安装缺失组件（${missing.length}）`
        : `安装缺失组件（${missing.length}）`;
    const button = makeButton(label, "primary tiny", (event) => {
      void installPackage(event.currentTarget, definition, missing.length);
    });
    button.disabled = active.length > 0;
    actions.push(button);
  } else {
    const key = `package:${definition.id}`;
    const button = makeButton(
      requested.has(key) ? "已提交申请" : "申请安装",
      "ghost tiny",
      (event) => {
        void requestPackage(event.currentTarget, definition);
      },
    );
    button.disabled = requested.has(key);
    actions.push(button);
  }
  if (isAdmin() && active.length > 0) {
    actions.push(makeButton("下载管理器", "ghost tiny", openDownloads));
  }
  return buildModelCard({
    title: definition.name,
    variant: "组合模型",
    status: definition.installed
      ? { text: "已安装", kind: "ready" }
      : active.length > 0
        ? { text: "下载中", kind: "pending" }
        : { text: `缺少 ${missing.length} 个`, kind: "missing" },
    badges: [
      { text: "ComfyUI", kind: "channel" },
      { text: `${definition.installedCount} / ${definition.total} 个组件`, kind: definition.installed ? "ready" : "missing" },
    ],
    note: definition.description,
    facts: [formatBytes(definition.bytes), `${definition.total} 个组件`],
    progress: active.length > 0 ? taskSummary(active[0]) : "",
    error: failed?.error ?? "",
    details,
    actions,
  });
}

function filterEntries(entries) {
  const query = modelState.comfyQuery.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (modelState.comfyInstalledOnly && !entry.installed) {
      return false;
    }
    if (modelState.comfyType !== "" && entry.type !== modelState.comfyType) {
      return false;
    }
    if (query === "") {
      return true;
    }
    return [entry.name, entry.base, entry.relative, entry.description, entry.typeLabel]
      .some((value) => value.toLocaleLowerCase().includes(query));
  });
}

function buildCatalogList(entries) {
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

function typeOptions(entries) {
  const types = new Map();
  for (const entry of entries) {
    const value = types.get(entry.type) ?? { label: entry.typeLabel, count: 0 };
    value.count += 1;
    types.set(entry.type, value);
  }
  return [...types.entries()]
    .sort((left, right) => left[1].label.localeCompare(right[1].label, "zh-Hans-CN"))
    .map(([type, value]) => ({ type, label: value.label, count: value.count }));
}

export function buildComfyuiSection() {
  const view = modelState.comfyView;
  const fragment = document.createDocumentFragment();
  if (view === null) {
    fragment.append(sectionTitle("ComfyUI 模型库", "正在读取 ComfyUI Manager 模型目录…"));
    fragment.append(create("p", "resource-empty", "正在读取模型目录。"));
    return fragment;
  }
  if (view.error) {
    const actions = isAdmin()
      ? [makeButton("设置 ComfyUI 路径", "primary small", setComfyPath)]
      : [];
    fragment.append(sectionHeader("ComfyUI 模型库", "ComfyUI 模型目录管理", actions));
    fragment.append(create("p", "resource-empty", view.error));
    return fragment;
  }
  const entries = Array.isArray(view.entries) ? view.entries : [];
  const packages = Array.isArray(view.packages) ? view.packages : [];
  const installedCount = entries.filter((entry) => entry.installed).length;
  const manager = view.manager ?? {};
  const actions = [];
  if (view.root?.available && isAdmin()) {
    actions.push(makeButton("打开模型目录", "ghost small", () => {
      void openComfyDirectory().catch((error) => {
        statusText(`无法打开模型目录：${error.message}`);
      });
    }));
  }
  if (isAdmin()) {
    actions.push(makeButton("下载管理器", "ghost small", openDownloads));
  }
  fragment.append(sectionHeader(
    "ComfyUI 模型库",
    manager.available
      ? `来自 ComfyUI Manager，直接下载到 ComfyUI 模型目录；已安装 ${installedCount} 个，LoRA 在 LoRA 管理中处理。`
      : "未找到 ComfyUI Manager 模型目录，仍可安装组合模型。",
    actions,
  ));
  if (!view.root?.available) {
    const notice = create("div", "resource-notice");
    notice.append(create("p", "", "ComfyUI 模型目录当前不可用。安装目录创建后，模型会自动出现在这里。"));
    if (isAdmin()) {
      notice.append(makeButton("设置 ComfyUI 路径", "primary small", setComfyPath));
    }
    fragment.append(notice);
  }
  if (!manager.available) {
    const notice = create("div", "resource-notice");
    notice.append(create(
      "p",
      "",
      "ComfyUI Manager 的模型目录文件没有找到；可以安装或启动一次 ComfyUI Manager 后再刷新，下面的组合模型仍可直接安装。",
    ));
    fragment.append(notice);
  }

  if (packages.length > 0) {
    fragment.append(sectionTitle("组合模型", "一次安装缺失的扩散模型、文本编码器与 VAE"));
    const grid = create("div", "model-card-grid");
    for (const definition of packages) {
      grid.append(buildPackageCard(definition));
    }
    fragment.append(grid);
  }

  fragment.append(sectionTitle("模型目录", "按类型、基础模型与安装状态筛选"));
  const options = typeOptions(entries);
  if (modelState.comfyType !== "" && !options.some((option) => option.type === modelState.comfyType)) {
    modelState.comfyType = "";
  }
  const filters = create("div", "resource-file-toolbar");
  const search = create("input");
  search.type = "search";
  search.className = "search";
  search.placeholder = "搜索模型名称、基础模型或文件名";
  search.value = modelState.comfyQuery;
  const typeSelect = create("select");
  const allTypes = create("option", "", "全部类型");
  allTypes.value = "";
  typeSelect.append(allTypes);
  for (const option of options) {
    const item = create("option", "", `${option.label} · ${option.count}`);
    item.value = option.type;
    typeSelect.append(item);
  }
  typeSelect.value = modelState.comfyType;
  const installedLabel = create("label", "resource-meta");
  const installedInput = create("input");
  installedInput.type = "checkbox";
  installedInput.checked = modelState.comfyInstalledOnly;
  installedLabel.append(installedInput, create("span", "", "仅看已安装"));
  filters.append(search, typeSelect, installedLabel);
  fragment.append(filters);

  const count = create("span", "resource-meta", "");
  fragment.append(count);
  const list = create("div");
  fragment.append(list);
  const more = makeButton("加载更多", "ghost small", () => {
    modelState.comfyLimit += 60;
    render();
  });
  fragment.append(more);

  let timer = null;
  function render() {
    const filtered = filterEntries(entries);
    const shown = filtered.slice(0, modelState.comfyLimit);
    list.innerHTML = "";
    list.append(buildCatalogList(shown));
    count.textContent = `显示 ${shown.length} / ${filtered.length} 个模型`;
    more.hidden = shown.length >= filtered.length;
  }
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      modelState.comfyQuery = search.value;
      modelState.comfyLimit = 60;
      render();
    }, 200);
  });
  typeSelect.addEventListener("change", () => {
    modelState.comfyType = typeSelect.value;
    modelState.comfyLimit = 60;
    render();
  });
  installedInput.addEventListener("change", () => {
    modelState.comfyInstalledOnly = installedInput.checked;
    modelState.comfyLimit = 60;
    render();
  });
  render();
  return fragment;
}
