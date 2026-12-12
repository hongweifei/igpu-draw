// 模型页签：模型、运行方式、模型文件与装载状态。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { openEnginePanel } from "../engines/index.js";
import { loadModelById } from "../generation/generator.js";
import { unloadAll as unloadModels } from "../generation/status.js";
import { state } from "../core/store.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import {
  buildCustomInstall,
  buildImportInstall,
  buildRepositoryInstall,
  buildRequirement,
  focusInstall,
  focusImportFor,
  installSource,
} from "./install.js";
import { attachModelFile } from "./attach.js";
import { deleteCustomPreset, openCustomEditor } from "./custom.js";
import { buildRyzenModelCard, setRyzenModelView, stopRyzenAiPolling } from "./ryzenai.js";
import { openModelSettings } from "./settings.js";
import {
  badge,
  formatBytes,
  groupModels,
  hideModelManager,
  roots,
  sectionTitle,
  statusText,
  summary,
  variantLabel,
} from "./shared.js";
import { modelState } from "./state.js";

document.addEventListener("model-base-stale", () => {
  if (!el.modelOverlay.hidden && modelState.activeTab === "base") {
    void loadBase();
  }
});

function presetLoaded(preset) {
  const entry = modelState.baseView?.loaded?.[preset.channel];
  return entry !== undefined && entry.presetId === preset.id;
}

function loadPresetFromManager(preset) {
  if (state.busy) {
    statusText("当前有作业正在运行，结束或停止后再装载模型");
    return;
  }
  hideModelManager();
  setStatus("正在装载模型", preset.label);
  loadModelById(preset.id, preset.channel).catch((error) => {
    setStatus("装载失败", error.message);
    showToast("装载失败", { detail: error.message, kind: "error" });
  });
}

function unloadPresetFromManager(preset, button) {
  if (state.busy) {
    statusText("当前有作业正在运行，结束或停止后再卸载模型");
    return;
  }
  button.disabled = true;
  setStatus("正在卸载模型", preset.label);
  unloadModels(preset.channel)
    .then(() => {
      setStatus("模型已卸载", preset.label);
      return loadBase();
    })
    .catch((error) => {
      button.disabled = false;
      setStatus("卸载失败", error.message);
      showToast("卸载失败", { detail: error.message, kind: "error" });
    });
}

function installOpenvinoPreset(preset, button) {
  button.disabled = true;
  statusText(`正在下载 OpenVINO 模型：${preset.label}`);
  postJson("/api/models/openvino/install", { id: preset.openvino.catalogId })
    .then((task) => {
      statusText(`OpenVINO 模型已加入下载管理器 · ${task.phase}`);
      setStatus("OpenVINO 模型下载中", preset.label);
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`OpenVINO 模型下载失败：${error.message}`);
      showToast("OpenVINO 模型下载失败", { detail: error.message, kind: "error" });
    });
}

function deleteOpenvinoPreset(preset, button) {
  const confirmed = window.confirm(
    `删除 OpenVINO 模型？\n\n${preset.label}\n\n只删除本地 IR 模型目录，不会删除其他模型或配置。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  postJson("/api/models/openvino/delete", { id: preset.openvino.catalogId })
    .then(() => {
      statusText(`已删除 OpenVINO 模型：${preset.label}`);
      setStatus("OpenVINO 模型已删除", preset.label);
      return loadBase();
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`OpenVINO 模型删除失败：${error.message}`);
      showToast("OpenVINO 模型删除失败", { detail: error.message, kind: "error" });
    });
}

function buildPresetActions(preset) {
  const row = create("div", "resource-preset-actions");
  if (presetLoaded(preset)) {
    row.append(badge("已装载", "ready"));
    row.append(
      makeButton("卸载", "ghost tiny", (event) => {
        unloadPresetFromManager(preset, event.currentTarget);
      }),
    );
  } else if (preset.npu === true && preset.weightsReady !== true) {
    row.append(makeButton("准备权重", "ghost tiny", () => {
      hideModelManager();
      void openEnginePanel();
    }));
  } else if (preset.ready === true) {
    row.append(makeButton("装载", "ghost tiny", () => {
      loadPresetFromManager(preset);
    }));
  }
  if (preset.custom === true) {
    row.append(makeButton("编辑", "ghost tiny", () => {
      void openCustomEditor(preset.id);
    }));
    row.append(makeButton("删除", "ghost tiny danger-text", () => {
      void deleteCustomPreset(preset);
    }));
  }
  if (preset.openvino?.installable === true) {
    if (preset.ready === true) {
      row.append(makeButton("删除", "ghost tiny danger-text", (event) => {
        deleteOpenvinoPreset(preset, event.currentTarget);
      }));
    } else {
      row.append(makeButton("下载模型", "ghost tiny", (event) => {
        installOpenvinoPreset(preset, event.currentTarget);
      }));
    }
  }
  row.append(makeButton("参数", "ghost tiny", () => {
    openModelSettings(preset.id);
  }));
  return row;
}

function buildPreset(preset, sources, modelLabel, options = {}) {
  const card = create("article", "resource-preset");
  const head = create("div", "resource-preset-head");
  const variant = variantLabel(preset);
  const base = preset.modelLabel ?? modelLabel;
  const title = options.flat === true
    ? (variant !== "" && variant !== base ? `${base} · ${variant}` : base)
    : (variant === modelLabel ? "默认运行方式" : variant);
  const name = create("strong", "", title);
  name.title = preset.label;
  head.append(name);
  head.append(badge(preset.channelLabel, "channel"));
  if (preset.custom === true) {
    head.append(badge("自定义", "custom"));
  }
  if (!preset.npu) {
    head.append(badge(preset.rootLabel, "used"));
  }
  const missing = preset.requirements.filter((item) => !item.present).length;
  const unavailable = preset.npu !== true && preset.rootAvailable !== true;
  const managedMissing = preset.openvino?.installable === true && missing > 0;
  head.append(
    badge(
      preset.npu
        ? preset.weightsReady === true ? "权重就绪" : "权重缺失"
        : managedMissing ? "未下载" : unavailable ? "模型目录缺失" : missing === 0 ? "就绪" : `缺少 ${missing} 个`,
      preset.npu
        ? preset.weightsReady === true ? "ready" : "missing"
        : unavailable ? "missing" : missing === 0 ? "ready" : "missing",
    ),
  );
  if (preset.npu) {
    const actions = buildPresetActions(preset);
    actions.classList.add("inline");
    head.append(actions);
  }
  card.append(head);
  if (preset.note !== "") {
    card.append(create("p", "hint", preset.note));
  }

  if (preset.npu) {
    return card;
  }

  for (const requirement of preset.requirements) {
    if (requirement.managed === true && requirement.present !== true) {
      continue;
    }
    card.append(buildRequirement(requirement, sources));
  }
  const recipeDownload = buildRecipeDownload(preset, sources);
  if (recipeDownload !== null) {
    card.append(recipeDownload);
  }
  card.append(buildPresetActions(preset));
  return card;
}

function buildRecipeDownload(preset, sources) {
  const missing = preset.requirements.filter(
    (item) => !item.present && item.sourceId !== null && sources.get(item.sourceId) !== undefined,
  );
  if (preset.channel !== "thenoise" || missing.length === 0) {
    return null;
  }
  const row = create("div", "resource-preset-actions");
  const button = makeButton(`下载整套配方（${missing.length} 个文件）`, "ghost tiny", async () => {
    button.disabled = true;
    let added = 0;
    for (const requirement of missing) {
      const source = sources.get(requirement.sourceId);
      try {
        await postJson("/api/models/install", { id: source.id, root: requirement.root });
        added += 1;
      } catch (error) {
        statusText(`配方下载失败：${error.message}`);
        showToast("配方下载失败", { detail: error.message, kind: "error" });
        break;
      }
    }
    if (added > 0) {
      statusText(`整套配方已加入下载管理器（${added} 个文件）`);
      setStatus("配方模型已加入下载管理器", preset.label);
      setTimeout(() => {
        document.dispatchEvent(new CustomEvent("model-base-stale"));
      }, 1500);
    }
    button.disabled = false;
  });
  row.append(button);
  return row;
}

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
  if (item.usedBy.length > 0) {
    const used = create("span", "resource-tags");
    for (const label of item.usedBy) {
      used.append(badge(label, "used"));
    }
    copy.append(used);
  }
  row.append(copy);

  if (item.usedBy.length === 0) {
    const attach = makeButton("接入", "ghost tiny", async () => {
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
    attach.title = `把 ${item.path} 接入为运行方式`;
    row.append(attach);
  }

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
  section.append(head);
  if (!root.available) {
    section.append(create("p", "hint", "该推理引擎没有暴露模型目录。"));
    return section;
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
  if (root.categories.length === 0) {
    section.append(create("p", "resource-empty", "这个模型目录为空。"));
    return section;
  }
  for (const category of root.categories) {
    const block = create("div", "resource-category");
    const categoryHead = create("div", "resource-category-head");
    categoryHead.append(create("strong", "", category.label));
    categoryHead.append(create("span", "counter", String(category.items.length)));
    block.append(categoryHead);
    for (const item of category.items) {
      block.append(buildModelRow(item, root));
    }
    section.append(block);
  }
  return section;
}


function sourceMap() {
  return new Map((modelState.baseView?.sources ?? []).map((source) => [source.id, source]));
}

function buildSectionTabs(sections) {
  const tabs = create("div", "resource-tabs resource-subtabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "模型管理分区");
  for (const section of sections) {
    const button = create("button", "resource-tab", section.label);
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
  const toolbar = create("div", "resource-toolbar");
  toolbar.append(makeButton("新建模型", "ghost small", () => {
    void openCustomEditor();
  }));
  toolbar.append(makeButton("运行参数", "ghost small", () => {
    openModelSettings();
  }));
  const add = makeButton("添加模型", "ghost small", () => focusInstall("import"));
  add.title = "本地导入、直链下载或从仓库安装";
  toolbar.append(add);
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
  toolbar.append(syncRecipes);
  fragment.append(toolbar);
  fragment.append(sectionTitle(
    "模型库",
    engineView ? "按推理引擎列出全部运行方式" : "按模型系列分组；同一系列的不同运行方式放在一起",
  ));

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
    const flat = create("div", "resource-presets");
    for (const model of shown) {
      for (const preset of model.variants) {
        flat.append(
          preset.ryzen === true
            ? buildRyzenModelCard(preset, { flat: true })
            : buildPreset(preset, sources, model.label, { flat: true }),
        );
      }
    }
    fragment.append(flat);
    return fragment;
  }

  const modelList = create("div", "resource-models");
  for (const model of shown) {
    const box = create("section", "resource-model");
    const modelHead = create("div", "resource-model-head");
    modelHead.append(create("strong", "", model.label));
    modelHead.append(create("span", "resource-meta", `${model.variants.length} 种运行方式`));
    box.append(modelHead);
    const grid = create("div", "resource-presets");
    for (const preset of model.variants) {
      grid.append(preset.ryzen === true ? buildRyzenModelCard(preset) : buildPreset(preset, sources, model.label));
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
  fragment.append(sectionTitle("导入与安装", "本地导入、仓库下载与自定义运行方式"));
  fragment.append(buildImportInstall(allRoots));
  fragment.append(buildRepositoryInstall(allRoots));
  fragment.append(buildCustomInstall(allRoots));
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
    { id: "files", label: "模型文件", count },
    { id: "install", label: "导入与安装", count: null },
  ];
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


export async function loadBase() {
  const ticket = ++modelState.baseRequest;
  statusText("正在读取模型清单…");
  try {
    const payload = await getJson("/api/models");
    if (ticket !== modelState.baseRequest) {
      return;
    }
    modelState.baseView = payload;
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
