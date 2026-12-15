// 模型页签：模型、运行方式、模型文件与装载状态。

import { getJson, postJson } from "../core/api.js";
import { openEnginePanel } from "../engines/index.js";
import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { isSettingsSection } from "../settings/index.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import {
  buildCustomInstall,
  buildImportInstall,
  buildOpenvinoConvert,
  buildRepositoryInstall,
  focusInstall,
} from "./install.js";
import { attachModelFile } from "./attach.js";
import { openCustomEditor } from "./custom.js";
import { buildPresetCard } from "./preset-card.js";
import { buildRyzenModelCard, setRyzenModelView, stopRyzenAiPolling } from "./ryzenai.js";
import { buildComfyuiSection } from "./comfyui.js";
import { openModelSettings } from "./settings.js";
import {
  badge,
  formatBytes,
  groupModels,
  roots,
  sectionHeader,
  sectionTitle,
  statusText,
  summary,
} from "./shared.js";
import { modelState } from "./state.js";

const fileViews = new Map();

document.addEventListener("model-base-stale", () => {
  if (isSettingsSection("model") && modelState.activeTab === "base") {
    void loadBase();
  }
});

function buildModelRow(item, root) {
  const row = create("div", "resource-file");
  const copy = create("div", "resource-file-copy");
  const title = create("strong", "", item.label);
  copy.append(title);
  copy.append(create("code", "resource-path", item.path));
  const meta = [formatBytes(item.bytes), item.format.toUpperCase(), item.architecture, item.title]
    .filter((value) => typeof value === "string" && value !== "")
    .join(" · ");
  if (meta !== "") {
    copy.append(create("span", "resource-meta", meta));
  }
  if (item.extra === true) {
    copy.append(create("span", "resource-meta", `额外路径 · ${item.sourceDirectory ?? ""}`));
  }
  if ((item.usedBy ?? []).length > 0) {
    const used = create("span", "resource-tags");
    for (const label of item.usedBy) {
      used.append(badge(label, "used"));
    }
    copy.append(used);
  }
  row.append(copy);

  if ((item.extra !== true || root.id === "workbench") && item.usedBy.length === 0) {
    const needsSetup = root.id === "comfyui" && item.category !== "checkpoints";
    const attach = makeButton(needsSetup ? "配置运行方式" : "接入", "ghost tiny", async () => {
      attach.disabled = true;
      try {
        const result = await attachModelFile({
          root: root.id,
          path: item.path,
          label: item.label,
          family: item.label,
        });
        if (result.opened === true) {
          attach.disabled = false;
        }
      } catch (error) {
        attach.disabled = false;
        statusText(`接入失败：${error.message}`);
        setStatus("模型接入失败", error.message);
        showToast("模型接入失败", { detail: error.message, kind: "error" });
      }
    });
    attach.title = needsSetup
      ? `文件已下载到 ComfyUI；如需在 iGPU Draw 中使用，请配置匹配的 CLIP、VAE 与 API 工作流`
      : `把 ${item.path} 接入为运行方式`;
    row.append(attach);
  }

  if (isAdmin() && item.extra !== true) {
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      const confirmed = window.confirm(
        `删除模型文件？\n\n${root.label}：${item.path}\n\n只删除该模型目录中的文件，下载缓存不会删除。此操作无法撤销。`,
      );
      if (!confirmed) {
        return;
      }
      remove.disabled = true;
      postJson("/api/models/delete", { root: root.id, path: item.path })
        .then(() => {
          statusText(`已删除：${item.path}`);
          setStatus("模型已删除", item.path);
          return loadBase();
        })
        .catch((error) => {
          remove.disabled = false;
          statusText(`删除失败：${error.message}`);
          setStatus("模型删除失败", error.message);
        });
    });
    row.append(remove);
  }
  return row;
}

function buildRootSection(root) {
  const section = create("section", "resource-root");
  const head = create("div", "resource-root-head");
  head.append(create("strong", "", root.label));
  head.append(
    badge(
      root.available ? (root.primaryExists ? "可用" : "额外路径可用") : "未找到",
      root.available ? "ready" : "missing",
    ),
  );
  head.append(
    create(
      "span",
      "resource-meta",
      `${root.count} 个 · ${formatBytes(root.totalBytes)} · ${root.directory}`,
    ),
  );
  if (root.available && isAdmin()) {
    const open = makeButton("打开目录", "ghost tiny", async () => {
      open.disabled = true;
      try {
        const result = await postJson("/api/models/open", { root: root.id });
        statusText("已在文件管理器中打开", result.directory ?? root.directory);
      } catch (error) {
        statusText(`无法打开目录：${error.message}`);
      } finally {
        open.disabled = false;
      }
    });
    open.title = `在系统文件管理器中打开 ${root.directory}`;
    head.append(open);
  }
  section.append(head);
  if (!root.available) {
    section.append(create("p", "hint", "该推理引擎没有暴露模型目录。"));
    return section;
  }
  const extraDirectories = (root.directories ?? []).slice(1);
  if (extraDirectories.length > 0) {
    const extras = create("div", "resource-extra-paths");
    extras.append(create("span", "resource-meta", "额外模型目录"));
    for (const directory of extraDirectories) {
      extras.append(create("code", "resource-path", directory));
    }
    section.append(extras);
  }
  if (root.extraPaths.length > 0) {
    const extras = create("div", "resource-extra-paths");
    extras.append(create("span", "resource-meta", "额外搜索路径"));
    for (const extra of root.extraPaths) {
      extras.append(create("code", "resource-path", `${extra.category} → ${extra.directory}`));
    }
    section.append(extras);
  }
  if (!root.primaryExists) {
    section.append(create("p", "hint", "主模型目录不存在；额外搜索路径仍可提供模型，安装会创建主目录。"));
  }
  if (root.count === 0) {
    section.append(create("p", "resource-empty", "这个模型目录为空。"));
    return section;
  }

  const state = fileViews.get(root.id) ?? {
    q: "",
    category: "",
    items: [],
    offset: 0,
    total: root.count,
    nextOffset: 0,
    ticket: 0,
  };
  fileViews.set(root.id, state);

  const filters = create("div", "resource-filters");
  const chips = create("div", "chips");
  for (const category of [{ id: "", label: "全部", count: root.count }, ...root.categories]) {
    const chip = create("button", "chip", category.label);
    chip.type = "button";
    chip.dataset.category = category.id;
    chip.append(create("span", "counter", String(category.count)));
    chip.classList.toggle("active", state.category === category.id);
    chip.addEventListener("click", () => {
      if (state.category === category.id) {
        return;
      }
      state.category = category.id;
      state.items = [];
      state.offset = 0;
      state.nextOffset = 0;
      list.innerHTML = "";
      renderChips();
      void loadFilePage(root, state, list, more, count, true);
    });
    chips.append(chip);
  }
  const renderChips = () => {
    for (const chip of chips.children) {
      const id = chip.dataset.category;
      chip.classList.toggle("active", state.category === id);
    }
  };
  filters.append(chips);
  section.append(filters);

  const toolbar = create("div", "resource-file-toolbar");
  const search = create("input");
  search.type = "search";
  search.className = "search";
  search.placeholder = "搜索文件名、标题或架构";
  search.value = state.q;
  const count = create("span", "resource-meta", "");
  toolbar.append(search, count);
  section.append(toolbar);

  const list = create("div", "resource-file-list");
  section.append(list);
  const more = makeButton("加载更多", "ghost small", () => {
    void loadFilePage(root, state, list, more, count, false);
  });
  more.hidden = true;
  section.append(more);

  let timer = null;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.q = search.value;
      state.items = [];
      state.offset = 0;
      state.nextOffset = 0;
      list.innerHTML = "";
      void loadFilePage(root, state, list, more, count, true);
    }, 250);
  });

  void loadFilePage(root, state, list, more, count, true);
  return section;
}

function renderFileItems(list, items, root) {
  list.innerHTML = "";
  const groups = new Map();
  for (const item of items) {
    const label = item.categoryLabel ?? "其他";
    const group = groups.get(label) ?? [];
    group.push(item);
    groups.set(label, group);
  }
  for (const [label, groupItems] of groups) {
    const group = create("div", "resource-category");
    const head = create("div", "resource-category-head");
    head.append(create("strong", "", label), create("span", "counter", String(groupItems.length)));
    group.append(head);
    for (const item of groupItems) {
      group.append(buildModelRow(item, root));
    }
    list.append(group);
  }
}

async function loadFilePage(root, state, list, more, count, reset) {
  if (state.nextOffset === null) {
    return;
  }
  const ticket = ++state.ticket;
  more.disabled = true;
  more.textContent = "正在读取…";
  try {
    const query = new URLSearchParams({
      root: root.id,
      offset: String(reset ? 0 : state.offset),
      limit: "50",
      q: state.q,
      category: state.category,
    });
    const payload = await getJson(`/api/models/files?${query.toString()}`);
    if (ticket !== state.ticket) {
      return;
    }
    state.items = reset ? payload.items : [...state.items, ...payload.items];
    state.offset = payload.offset + payload.items.length;
    state.total = payload.total;
    state.nextOffset = payload.nextOffset;
    renderFileItems(list, state.items, root);
    count.textContent = `已加载 ${state.items.length} / ${state.total}`;
    more.hidden = state.nextOffset === null;
    more.textContent = "加载更多";
  } catch (error) {
    count.textContent = `读取失败：${error.message}`;
  } finally {
    more.disabled = false;
  }
}

function sourceMap() {
  return new Map((modelState.baseView?.sources ?? []).map((source) => [source.id, source]));
}

function buildSectionTabs(sections) {
  const tabs = create("div", "tab-strip resource-tabs resource-subtabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "模型管理分区");
  for (const section of sections) {
    const button = create("button", "tab-pill resource-tab", section.label);
    button.type = "button";
    button.dataset.section = section.id;
    button.setAttribute("role", "tab");
    const active = section.id === modelState.baseSection;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    if (section.count !== null) {
      button.append(create("span", "counter", String(section.count)));
    }
    button.addEventListener("click", () => {
      if (modelState.baseSection === section.id) {
        return;
      }
      modelState.baseSection = section.id;
      renderBase();
      el.modelBody.scrollTop = 0;
    });
    tabs.append(button);
  }
  return tabs;
}

function mergeModelGroups(localGroups, ryzenItems) {
  const groups = localGroups.map((group) => ({ ...group, variants: [...group.variants] }));
  const byModel = new Map(groups.map((group) => [group.id, group]));
  for (const item of ryzenItems) {
    const id = item.modelId ?? `family:${item.family ?? item.label}`;
    let group = byModel.get(id);
    if (group === undefined) {
      group = {
        id,
        label: item.modelLabel ?? item.family ?? item.label,
        variants: [],
      };
      byModel.set(id, group);
      groups.push(group);
    }
    group.variants.push({ ...item, ryzen: true });
  }
  return groups;
}

function matchesLibraryFilter(preset, filter) {
  if (filter === "all") {
    return true;
  }
  if (filter === "local") {
    return preset.ryzen !== true && preset.custom !== true && preset.ready === true;
  }
  if (filter === "custom") {
    return preset.custom === true;
  }
  if (filter.startsWith("channel:")) {
    return preset.channel === filter.slice("channel:".length);
  }
  return true;
}

function filterModelGroups(groups, filter) {
  if (filter === "all") {
    return groups;
  }
  return groups
    .map((group) => {
      const variants = group.variants.filter((preset) => matchesLibraryFilter(preset, filter));
      return variants.length === 0 ? null : { ...group, variants };
    })
    .filter((group) => group !== null);
}

const CHANNEL_ORDER = ["openvino", "thenoise", "comfyui", "npu", "ryzenai", "sd-cpp"];

function libraryFilters(models) {
  const channels = new Map();
  for (const model of models) {
    for (const preset of model.variants) {
      if (preset.channel !== undefined && !channels.has(preset.channel)) {
        channels.set(preset.channel, String(preset.channelLabel ?? preset.channel).replace(/（[^）]*）/g, ""));
      }
    }
  }
  const channelFilters = [...channels.entries()]
    .sort((left, right) => {
      const leftIndex = CHANNEL_ORDER.indexOf(left[0]);
      const rightIndex = CHANNEL_ORDER.indexOf(right[0]);
      return (leftIndex === -1 ? CHANNEL_ORDER.length : leftIndex) - (rightIndex === -1 ? CHANNEL_ORDER.length : rightIndex);
    })
    .map(([channel, label]) => ({
      id: `channel:${channel}`,
      label,
      match: (preset) => preset.channel === channel,
    }));
  const filters = [
    { id: "all", label: "全部", match: () => true },
    { id: "local", label: "本地", match: (preset) => matchesLibraryFilter(preset, "local") },
    ...channelFilters,
    { id: "custom", label: "自定义", match: (preset) => preset.custom === true },
  ];
  return filters.map((filter) => ({
    ...filter,
    count: models.filter((model) => model.variants.some((preset) => filter.match(preset))).length,
  }));
}

function buildModelSection(models, sources) {
  const fragment = document.createDocumentFragment();
  const engineView = modelState.libraryFilter.startsWith("channel:");
  const comfyView = modelState.libraryFilter === "channel:comfyui";
  const actions = [];
  const createModel = makeButton(comfyView ? "组合组件模型" : "新建模型", "ghost small", () => {
    void openCustomEditor();
  });
  if (comfyView) {
    createModel.title = "选择 UNet、CLIP、VAE 与工作流，接入 ComfyUI 组件模型";
  }
  actions.push(createModel);
  actions.push(makeButton("运行参数", "ghost small", () => {
    openModelSettings();
  }));
  if (isAdmin()) {
    const add = makeButton("添加模型", "ghost small", () => focusInstall("import"));
    add.title = "本地导入、直链下载或从仓库安装";
    actions.push(add);
    const syncRecipes = makeButton("更新 TheNoise 配方", "ghost small", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      statusText("正在把 TheNoise 官方配方加入下载管理器…");
      try {
        const task = await postJson("/api/models/thenoise-recipes/sync");
        statusText(`TheNoise 配方已加入下载管理器 · ${task.phase}`);
        setStatus("TheNoise 配方正在同步", "下载完成后模型清单会自动刷新");
      } catch (error) {
        statusText(`配方同步失败：${error.message}`);
        setStatus("TheNoise 配方同步失败", error.message);
        showToast("配方同步失败", { detail: error.message, kind: "error" });
      } finally {
        button.disabled = false;
      }
    });
    syncRecipes.title = "从 TheNoise 官方仓库下载最新图像配方";
    actions.push(syncRecipes);
  } else {
    const importModel = makeButton("导入模型", "ghost small", () => focusInstall("import"));
    importModel.title = "从浏览器上传或本机路径导入模型文件";
    actions.push(importModel);
  }
  fragment.append(sectionHeader(
    "模型库",
    engineView ? "按推理引擎列出全部运行方式" : "按模型系列分组；同一系列的不同运行方式放在一起",
    actions,
  ));

  if (!roots().some((root) => root.id === "comfyui")) {
    const notice = create("div", "resource-notice");
    notice.append(
      create(
        "p",
        "",
        "配置 ComfyUI 安装目录后，工作台会自动发现检查点，并在「ComfyUI 模型」分区提供 ComfyUI Manager 模型目录下载；组件式模型可以在模型管理中组合。",
      ),
    );
    if (isAdmin()) {
      notice.append(makeButton("设置 ComfyUI 路径", "primary small", () => {
        document.dispatchEvent(new CustomEvent("model-manager-close"));
        void openEnginePanel();
      }));
    }
    fragment.append(notice);
  }

  const filters = libraryFilters(models);
  if (!filters.some((filter) => filter.id === modelState.libraryFilter)) {
    modelState.libraryFilter = "all";
  }
  const filterBar = create("div", "resource-filters");
  const chips = create("div", "chips");
  for (const filter of filters) {
    const chip = create("button", "chip", filter.label);
    chip.type = "button";
    chip.append(create("span", "counter", String(filter.count)));
    chip.classList.toggle("active", modelState.libraryFilter === filter.id);
    chip.addEventListener("click", () => {
      if (modelState.libraryFilter === filter.id) {
        return;
      }
      modelState.libraryFilter = filter.id;
      renderBase();
    });
    chips.append(chip);
  }
  filterBar.append(chips);

  const shown = filterModelGroups(models, modelState.libraryFilter);
  fragment.append(filterBar);

  if (shown.length === 0) {
    fragment.append(create("p", "resource-empty", "该分类下没有模型。"));
    return fragment;
  }

  if (engineView) {
    const flat = create("div", "model-card-grid");
    for (const model of shown) {
      for (const preset of model.variants) {
        flat.append(
          preset.ryzen === true
            ? buildRyzenModelCard(preset, { flat: true })
            : buildPresetCard(preset, sources, model.label, { flat: true }),
        );
      }
    }
    fragment.append(flat);
    return fragment;
  }

  const modelList = create("div", "model-groups");
  for (const model of shown) {
    const box = create("section", "model-group");
    const modelHead = create("div", "model-group-head");
    modelHead.append(create("strong", "", model.label));
    modelHead.append(create("span", "resource-meta", `${model.variants.length} 种运行方式`));
    box.append(modelHead);
    const grid = create("div", "model-card-grid stacked");
    for (const preset of model.variants) {
      grid.append(preset.ryzen === true ? buildRyzenModelCard(preset) : buildPresetCard(preset, sources, model.label));
    }
    box.append(grid);
    modelList.append(box);
  }
  fragment.append(modelList);
  return fragment;
}

function buildFilesSection(allRoots) {
  const fragment = document.createDocumentFragment();
  fragment.append(sectionTitle("模型文件", "工作台与 ComfyUI 分别管理"));
  for (const root of allRoots) {
    fragment.append(buildRootSection(root));
  }
  return fragment;
}

function buildInstallSection(allRoots) {
  const fragment = document.createDocumentFragment();
  if (!isAdmin()) {
    fragment.append(sectionTitle("导入模型", "从浏览器上传或本机路径导入模型文件"));
    fragment.append(buildImportInstall(allRoots));
    return fragment;
  }
  fragment.append(sectionTitle("导入与安装", "本地导入、仓库下载与自定义运行方式"));
  fragment.append(buildImportInstall(allRoots));
  fragment.append(buildRepositoryInstall(allRoots));
  fragment.append(buildCustomInstall(allRoots));
  fragment.append(buildOpenvinoConvert());
  return fragment;
}

function renderBase() {
  stopRyzenAiPolling();
  el.modelBody.innerHTML = "";
  if (modelState.baseView === null) {
    el.modelBody.append(create("p", "resource-empty", "尚未读取模型清单。"));
    return;
  }
  const sources = sourceMap();
  const allRoots = roots();
  const count = allRoots.reduce((sum, root) => sum + root.count, 0);
  const totalBytes = allRoots.reduce((sum, root) => sum + root.totalBytes, 0);
  const loadedCount = Object.values(modelState.baseView.loaded ?? {}).filter((entry) => entry.presetId !== null).length;
  const presetCount = modelState.baseView.presets.length;
  const localGroups = groupModels(modelState.baseView.presets);
  const ryzenView = modelState.baseView.ryzenai ?? { items: [], installs: {} };
  const ryzenCount = ryzenView.items.length;
  const ryzenBytes = ryzenView.items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const libraryGroups = mergeModelGroups(localGroups, ryzenView.items);
  const customCount = modelState.baseView.presets.filter((preset) => preset.custom === true).length;
  const rootLabels = allRoots.map((root) => root.label).join(" · ");
  const sections = [
    { id: "library", label: "模型库", count: libraryGroups.length },
  ];
  if (allRoots.some((root) => root.id === "comfyui")) {
    sections.push({
      id: "comfy",
      label: "ComfyUI 模型",
      count: modelState.comfyView?.entries?.length ?? null,
    });
  }
  sections.push({ id: "files", label: "模型文件", count });
  sections.push({
    id: "install",
    label: isAdmin() ? "导入与安装" : "导入模型",
    count: null,
  });
  if (!sections.some((section) => section.id === modelState.baseSection)) {
    modelState.baseSection = "library";
  }
  setRyzenModelView(ryzenView);

  el.modelBody.append(
    summary(
      `${libraryGroups.length} 个模型 · ${presetCount + ryzenCount} 种运行方式 · ${count} 个模型文件 · ${formatBytes(totalBytes)}`,
      [
        customCount > 0 ? `其中 ${customCount} 个自定义运行方式` : "",
        ryzenCount > 0 ? `Ryzen AI ${ryzenCount} 个官方模型 · 缓存 ${formatBytes(ryzenBytes)}` : "",
        rootLabels,
        loadedCount > 0 ? `已装载 ${loadedCount} 种` : "未装载模型",
      ].filter((value) => value !== "").join(" · "),
    ),
  );
  el.modelBody.append(buildSectionTabs(sections));

  if (modelState.baseSection === "files") {
    el.modelBody.append(buildFilesSection(allRoots));
  } else if (modelState.baseSection === "install") {
    el.modelBody.append(buildInstallSection(allRoots));
  } else if (modelState.baseSection === "comfy") {
    el.modelBody.append(buildComfyuiSection());
  } else {
    el.modelBody.append(buildModelSection(libraryGroups, sources));
  }
}

document.addEventListener("model-section", (event) => {
  if (typeof event.detail !== "string" || modelState.baseView === null) {
    return;
  }
  if (modelState.baseSection === event.detail) {
    return;
  }
  modelState.baseSection = event.detail;
  if (modelState.activeTab === "base") {
    renderBase();
  }
});


export async function loadBase(refresh = false) {
  const ticket = ++modelState.baseRequest;
  statusText("正在读取模型清单…");
  try {
    if (refresh) {
      fileViews.clear();
    }
    const payload = await getJson(`/api/models${refresh ? "?refresh=1" : ""}`);
    if (ticket !== modelState.baseRequest) {
      return;
    }
    modelState.baseView = payload;
    if (payload.roots.some((root) => root.id === "comfyui")) {
      try {
        const comfyView = await getJson("/api/models/comfyui");
        if (ticket !== modelState.baseRequest) {
          return;
        }
        modelState.comfyView = comfyView;
      } catch (error) {
        if (ticket !== modelState.baseRequest) {
          return;
        }
        modelState.comfyView = {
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
          packages: [],
          error: error.message,
        };
      }
    } else {
      modelState.comfyView = null;
    }
    if (modelState.activeTab === "base") {
      renderBase();
      statusText("模型清单已更新");
      if (modelState.pendingFocus !== null) {
        const focus = modelState.pendingFocus;
        modelState.pendingFocus = null;
        focusInstall(focus);
      }
    }
  } catch (error) {
    statusText(`模型清单读取失败：${error.message}`);
    setStatus("模型清单读取失败", error.message);
  }
}
