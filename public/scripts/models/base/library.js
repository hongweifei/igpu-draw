// 模型库分区：本地模型分组、Ryzen AI 条目与筛选标签。
import { postJson } from "../../core/api.js";
import { openEnginePanel } from "../../engines/index.js";
import { setStatus } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { openCustomEditor } from "../custom.js";
import { focusInstall } from "../install.js";
import { buildPresetCard } from "../preset-card.js";
import { renderBase } from "./view.js";
import { buildRyzenModelCard } from "../ryzenai.js";
import { openModelSettings } from "../settings.js";
import { roots, sectionHeader, statusText } from "../shared.js";
import { modelState } from "../state.js";

export function mergeModelGroups(localGroups, ryzenItems) {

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

export function buildModelSection(models, sources) {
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
