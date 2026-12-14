// LoRA 页签：本地清单与 VigenFlow 清单的分类浏览、搜索、下载与管理。

import { getJson, postJson } from "../core/api.js";
import { refreshLoras } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { openEnginePanel } from "../engines/index.js";
import { revealTab } from "../core/layout.js";
import { locateLora } from "../loras/index.js";
import { openLoraDetail } from "../sites/lora-detail.js";
import { openLoraSite } from "../sites/lora-site.js";
import { state } from "../core/store.js";
import { create, makeButton } from "../core/ui.js";
import {
  badge,
  formatBytes,
  hideModelManager,
  sectionTitle,
  statusText,
  summary,
} from "./shared.js";
import { modelState } from "./state.js";
import { buildLoraImport } from "./lora-import.js";

const VIGENFLOW_STATUS = {
  ok: "可用",
  ready: "可用",
  available: "可用",
  download: "需下载",
  downloading: "下载中",
  missing: "缺失",
  error: "不可用",
  failed: "不可用",
};

function vigenflowStatus(status) {
  return VIGENFLOW_STATUS[status] ?? (status === "" ? "未知" : status);
}

function readyStatus(status) {
  return status === undefined || status === "" || ["ok", "ready", "available"].includes(status);
}

function missingStatus(status) {
  return status === "download" || status === "missing";
}

function keywordMatches(values) {
  const keyword = modelState.loraFilter.trim().toLowerCase();
  if (keyword === "") {
    return true;
  }
  return values
    .filter((value) => typeof value === "string" && value !== "")
    .some((value) => value.toLowerCase().includes(keyword));
}

function loraMatches(item) {
  return keywordMatches([item.label, item.path, item.trigger, item.baseModel, item.architecture]);
}

function vigenflowMatches(item) {
  return keywordMatches([item.name, item.file, item.trigger, item.model]);
}

function localStatusMatches() {
  return modelState.loraStatus === "all" || modelState.loraStatus === "ready";
}

function vigenflowStatusMatches(item) {
  if (modelState.loraStatus === "ready") {
    return readyStatus(item.status);
  }
  if (modelState.loraStatus === "missing") {
    return missingStatus(item.status);
  }
  if (modelState.loraStatus === "enabled") {
    return item.enabled === true;
  }
  return true;
}

function locateLoraItem(item) {
  hideModelManager();
  revealTab("loras");
  setStatus("正在定位 LoRA", item.path);
  refreshLoras()
    .then(async () => {
      if (!(await locateLora(item.path))) {
        setStatus("LoRA 不在当前通道清单中", item.path);
      }
    })
    .catch((error) => setStatus("LoRA 清单刷新失败", error.message));
}

function deleteLoraItem(item, button) {
  const confirmed = window.confirm(
    `删除 LoRA 文件？\n\n${item.path}\n\n文件、旁边的元数据以及 VigenFlow 清单中的对应注册都会被删除。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  statusText(`正在删除：${item.path}`);
  postJson("/api/loras/delete", { path: item.path })
    .then(() => {
      statusText(`已删除：${item.path}`);
      setStatus("LoRA 已删除", item.path);
      return loadLoras();
    })
    .then(() => {
      if (state.loraChannel !== "npu" || modelState.loraView?.vigenflow.running === true) {
        void refreshLoras().catch(() => {});
      }
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`删除失败：${error.message}`);
      setStatus("LoRA 删除失败", error.message);
    });
}

function buildLoraRow(item) {
  const row = create("div", "resource-lora");
  const copy = create("div", "resource-lora-copy");
  const head = create("div", "resource-lora-head");
  head.append(create("strong", "", item.label));
  if (item.source !== "") {
    head.append(badge(item.source === "civitai" ? "Civitai" : item.source, "used"));
  }
  copy.append(head);
  copy.append(create("code", "resource-path", item.path));
  if (item.extra === true && item.sourceDirectory) {
    copy.append(create("span", "resource-meta", `额外目录 · ${item.sourceDirectory}`));
  }

  const meta = [formatBytes(item.bytes), item.baseModel, item.architecture, item.title]
    .filter((value) => typeof value === "string" && value !== "")
    .join(" · ");
  if (meta !== "") {
    copy.append(create("span", "resource-meta", meta));
  }
  if (item.trigger !== "") {
    copy.append(create("span", "resource-trigger", `触发词 · ${item.trigger}`));
  }
  if (item.vigenflowModels.length > 0) {
    const tags = create("span", "resource-tags");
    for (const model of item.vigenflowModels) {
      tags.append(badge(model, "vigenflow"));
    }
    copy.append(tags);
  }
  if (item.pageUrl !== "") {
    const link = create("a", "resource-link", "来源");
    link.href = item.pageUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    copy.append(link);
  }
  row.append(copy);

  const actions = create("div", "resource-actions");
  actions.append(
    makeButton("详情", "ghost tiny", () => {
      openLoraDetail({
        title: item.label,
        subtitle: [item.baseModel, item.architecture].filter((value) => value !== "").join(" · "),
        facts: [
          ["路径", item.path],
          ["大小", formatBytes(item.bytes)],
          ["来源", item.source],
          ["触发词", item.trigger],
          ["VigenFlow", item.vigenflowModels.join("、")],
        ],
        triggers: item.trigger,
        description: item.title,
        link: item.pageUrl,
        source: "本地 LoRA",
      });
    }),
  );
  actions.append(makeButton("定位", "ghost tiny", () => locateLoraItem(item)));
  if (isAdmin()) {
    const remove = makeButton("删除", "ghost tiny danger-text", () => deleteLoraItem(item, remove));
    actions.append(remove);
  }
  row.append(actions);
  return row;
}

function localGroups(items) {
  const groups = new Map();
  for (const item of items) {
    const key = (item.baseModel ?? "").trim() || "未标注基础模型";
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return [...groups.entries()].sort(([left], [right]) => {
    if (left === right) {
      return 0;
    }
    if (left === "未标注基础模型") {
      return 1;
    }
    if (right === "未标注基础模型") {
      return -1;
    }
    return left.localeCompare(right);
  });
}

function buildLocalSection(all, visible, total = all.length) {
  const section = create("section", "resource-lora-section");
  section.append(sectionTitle("本地 LoRA", `${total} 个 · ${formatBytes(all.reduce((sum, item) => sum + item.bytes, 0))}`));
  if (total === 0) {
    section.append(create(
      "p",
      "resource-empty",
      isAdmin() ? "本地 LoRA 目录为空，打开 LoRA 站点下载。" : "本地 LoRA 目录为空，请联系管理员下载。",
    ));
    return section;
  }
  if (visible.length === 0) {
    section.append(create("p", "resource-empty", "没有匹配的本地 LoRA。"));
    return section;
  }
  for (const [baseModel, items] of localGroups(visible)) {
    const category = create("div", "resource-category");
    const head = create("div", "resource-category-head");
    head.append(create("strong", "", baseModel), create("span", "hint", `${items.length} 个`));
    category.append(head);
    for (const item of items) {
      category.append(buildLoraRow(item));
    }
    section.append(category);
  }
  return section;
}

function openVigenflowDetail(item) {
  const label = item.name !== "" ? item.name : item.file.replace(/\.safetensors$/i, "");
  openLoraDetail({
    title: label === "" ? "未命名 LoRA" : label,
    subtitle: item.model,
    facts: [
      ["模型", item.model],
      ["文件", item.file],
      ["状态", vigenflowStatus(item.status)],
      ["强度", item.scale === null ? "" : String(item.scale)],
      ["启用", item.enabled ? "已启用" : "未启用"],
    ],
    triggers: item.trigger,
    source: "VigenFlow",
  });
}

function queueDownload(model, file, button, label) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "加入中…";
  return postJson("/api/loras/vigenflow/download", file === "" ? { model } : { model, file })
    .then(() => {
      button.textContent = "已加入下载";
      statusText(`已加入下载管理器：${label}`);
      setStatus("LoRA 已加入下载管理器", label);
    })
    .catch((error) => {
      button.disabled = false;
      button.textContent = original;
      statusText(`下载加入失败：${error.message}`);
      setStatus("LoRA 下载加入失败", error.message);
    });
}

function buildVigenflowRow(item) {
  const row = create("div", "resource-file");
  const copy = create("div", "resource-file-copy");
  const label = item.name !== "" ? item.name : item.file.replace(/\.safetensors$/i, "");
  const head = create("div", "resource-lora-head");
  head.append(
    create("strong", "", label === "" ? "未命名 LoRA" : label),
    badge(vigenflowStatus(item.status), readyStatus(item.status) ? "ready" : "missing"),
  );
  copy.append(head);
  copy.append(create("code", "resource-path", item.file === "" ? "没有文件路径" : item.file));
  const meta = [
    item.trigger === "" ? "" : `触发词 ${item.trigger}`,
    item.scale === null ? "" : `强度 ${item.scale}`,
    item.enabled ? "已启用" : "",
  ]
    .filter((value) => value !== "")
    .join(" · ");
  if (meta !== "") {
    copy.append(create("span", "resource-meta", meta));
  }
  row.append(copy);

  const actions = create("div", "resource-row-actions");
  actions.append(makeButton("详情", "ghost tiny", () => openVigenflowDetail(item)));
  if (isAdmin() && missingStatus(item.status) && item.file !== "") {
    const download = makeButton("下载", "ghost tiny resource-download", () => {
      void queueDownload(item.model, item.file, download, label === "" ? item.file : label);
    });
    actions.append(download);
  }
  row.append(actions);
  return row;
}

function buildVigenflowSection(all, visible) {
  const section = create("section", "resource-lora-section");
  const missing = all.filter((item) => missingStatus(item.status)).length;
  const enabled = all.filter((item) => item.enabled).length;
  section.append(
    sectionTitle(
      "VigenFlow 清单",
      all.length === 0 ? "" : `${all.length} 个 · ${missing} 个需下载 · ${enabled} 个已启用`,
    ),
  );
  if (modelState.loraView.vigenflow?.running !== true) {
    section.append(create(
      "p",
      "hint",
      isAdmin()
        ? "VigenFlow 未运行。启动引擎后刷新，可查看当前模型清单。"
        : "VigenFlow 未运行，请联系管理员启动引擎。",
    ));
    if (isAdmin()) {
      section.append(
        makeButton("引擎面板", "ghost tiny", () => {
          hideModelManager();
          void openEnginePanel();
        }),
      );
    }
    return section;
  }
  if (all.length === 0) {
    section.append(create("p", "resource-empty", "当前 VigenFlow 清单中没有 LoRA。"));
    return section;
  }
  if (visible.length === 0) {
    section.append(create("p", "resource-empty", "没有匹配的 VigenFlow LoRA。"));
    return section;
  }

  const groups = new Map();
  for (const item of visible) {
    const list = groups.get(item.model) ?? [];
    list.push(item);
    groups.set(item.model, list);
  }
  for (const [model, items] of groups) {
    const missingItems = items.filter((item) => missingStatus(item.status) && item.file !== "");
    const group = create("div", "resource-vigenflow-group");
    const head = create("div", "resource-vigenflow-head");
    head.append(create("strong", "", model), create("span", "hint", `${items.length} 个 · ${missingItems.length} 个需下载`));
    if (isAdmin() && missingItems.length > 0) {
      const download = makeButton("下载缺失", "ghost tiny", () => {
        void queueDownload(model, "", download, `${model} 的缺失 LoRA`);
      });
      head.append(download);
    }
    group.append(head);
    for (const item of items) {
      group.append(buildVigenflowRow(item));
    }
    section.append(group);
  }
  return section;
}

function buildFilterGroup(label, options) {
  const group = create("div", "resource-filter-group");
  group.append(create("span", "resource-filter-label", label));
  const chips = create("div", "chips");
  for (const option of options) {
    const chip = create("button", "chip", option.label);
    chip.type = "button";
    chip.append(create("span", "counter", String(option.count)));
    chip.classList.toggle("active", option.active);
    chip.addEventListener("click", option.onSelect);
    chips.append(chip);
  }
  group.append(chips);
  return group;
}

function currentData() {
  const localAll = modelState.loraView.items ?? [];
  const vigenflow = modelState.loraView.vigenflow ?? { running: false, items: [] };
  const vigenflowAll = vigenflow.items ?? [];
  const localTotal = modelState.loraView?.count ?? localAll.length;
  const total = localTotal + vigenflowAll.length;
  return {
    localAll,
    localTotal,
    vigenflow,
    vigenflowAll,
    total,
    ready: localTotal + vigenflowAll.filter((item) => readyStatus(item.status)).length,
    missing: vigenflowAll.filter((item) => missingStatus(item.status)).length,
    enabled: vigenflowAll.filter((item) => item.enabled === true).length,
    totalBytes: modelState.loraView?.totalBytes ?? localAll.reduce((sum, item) => sum + item.bytes, 0),
  };
}

export function renderLoras() {
  el.modelBody.innerHTML = "";
  if (modelState.loraView === null) {
    el.modelBody.append(create("p", "resource-empty", "尚未读取 LoRA 清单。"));
    return;
  }
  const data = currentData();
  const { localAll, localTotal, vigenflowAll, total, ready, missing, enabled, totalBytes } = data;
  const localBytes = modelState.loraView.totalBytes ?? totalBytes;

  el.modelBody.append(
    summary(
      `${localTotal} 个本地 · ${formatBytes(localBytes)}`,
      `VigenFlow ${vigenflowAll.length} 个 · ${missing} 个需下载 · ${enabled} 个已启用`,
    ),
  );
  const directories = modelState.loraView.directories ?? [];
  if (directories.length > 1) {
    el.modelBody.append(create("p", "hint", `LoRA 目录：${directories.join("；")}`));
  }

  el.modelBody.append(buildLoraImport(() => {
    document.dispatchEvent(new CustomEvent("loras-changed"));
    void loadLoras({ refresh: true }).then(() => refreshLoras()).catch((error) => {
      setStatus("LoRA 清单刷新失败", error.message);
    });
  }));

  const toolbar = create("div", "resource-toolbar");
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索本地与 VigenFlow 的名称、路径、触发词、基础模型";
  search.value = modelState.loraFilter;
  let searchTimer = null;
  search.addEventListener("input", () => {
    modelState.loraFilter = search.value;
    renderResults();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void loadLoras();
    }, 250);
  });
  toolbar.append(search);
  if (isAdmin()) {
    toolbar.append(
      makeButton("打开 LoRA 站点", "ghost small", () => {
        hideModelManager();
        openLoraSite();
      }),
    );
  }
  el.modelBody.append(toolbar);

  const filters = create("div", "resource-filters");
  const scopeOptions = [
    { id: "all", label: "全部", count: total },
    { id: "local", label: "本地", count: localTotal },
    { id: "vigenflow", label: "VigenFlow", count: vigenflowAll.length },
  ].map((option) => ({
    ...option,
    active: modelState.loraScope === option.id,
    onSelect: () => {
      modelState.loraScope = option.id;
      renderLoras();
    },
  }));
  filters.append(buildFilterGroup("范围", scopeOptions));
  const statusOptions = [
    { id: "all", label: "全部", count: total },
    { id: "ready", label: "可用", count: ready },
    { id: "missing", label: "需下载", count: missing },
    { id: "enabled", label: "已启用", count: enabled },
  ].map((option) => ({
    ...option,
    active: modelState.loraStatus === option.id,
    onSelect: () => {
      modelState.loraStatus = option.id;
      renderLoras();
    },
  }));
  filters.append(buildFilterGroup("状态", statusOptions));
  el.modelBody.append(filters);

  const results = create("div", "resource-lora-results");
  results.id = "loraResults";
  el.modelBody.append(results);
  renderResults();
  if (modelState.loraView.nextOffset !== null) {
    el.modelBody.append(
      makeButton(`加载更多 · ${localAll.length} / ${localTotal}`, "ghost small", () => {
        void loadLoras({ offset: modelState.loraView.nextOffset, append: true });
      }),
    );
  }
}

// 搜索只更新结果区，输入框保持焦点与光标位置。
function renderResults() {
  const results = document.getElementById("loraResults");
  if (results === null || modelState.loraView === null) {
    return;
  }
  const { localAll, vigenflowAll } = currentData();
  const localTotal = modelState.loraView?.count ?? localAll.length;
  const localVisible = localStatusMatches()
    ? localAll.filter((item) => loraMatches(item))
    : [];
  const vigenflowVisible = vigenflowAll.filter(
    (item) => vigenflowMatches(item) && vigenflowStatusMatches(item),
  );

  results.innerHTML = "";
  const renderedLocal =
    localStatusMatches()
    && modelState.loraScope !== "vigenflow"
    && (localAll.length > 0 || modelState.loraScope === "local");
  if (renderedLocal) {
    results.append(buildLocalSection(localAll, localVisible, localTotal));
  }
  const renderedVigenflow = modelState.loraScope !== "local";
  if (renderedVigenflow) {
    results.append(buildVigenflowSection(vigenflowAll, vigenflowVisible));
  }
  if (!renderedLocal && !renderedVigenflow) {
    results.append(create("p", "resource-empty", "没有匹配的 LoRA。"));
  }
}

export async function loadLoras({ offset = 0, append = false, refresh = false } = {}) {
  const ticket = ++modelState.loraRequest;
  statusText("正在读取 LoRA 清单…");
  try {
    const query = new URLSearchParams({
      offset: String(offset),
      limit: "100",
      q: modelState.loraFilter,
    });
    if (refresh) {
      query.set("refresh", "1");
    }
    const payload = await getJson(`/api/loras/manage?${query.toString()}`);
    if (ticket !== modelState.loraRequest) {
      return;
    }
    if (typeof payload.platform === "string") {
      modelState.platform = payload.platform;
    }
    const previous = append ? (modelState.loraView?.items ?? []) : [];
    modelState.loraView = {
      ...payload,
      items: append ? [...previous, ...payload.items] : payload.items,
    };
    if (modelState.activeTab === "loras") {
      renderLoras();
      statusText("LoRA 清单已更新");
    }
  } catch (error) {
    statusText(`LoRA 清单读取失败：${error.message}`);
    setStatus("LoRA 清单读取失败", error.message);
  }
}
