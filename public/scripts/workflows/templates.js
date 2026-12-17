// 工作流模板画廊：模型模板卡片、搜索与通道/系列/模式筛选。

import { create, makeButton } from "../core/ui.js";
import { badge } from "../models/shared.js";

const FALLBACK_MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};

const STATUS_KINDS = {
  ready: "ready",
  "needs-engine": "missing",
  "needs-files": "missing",
  "not-installed": "missing",
  "needs-weights": "missing",
  unsupported: "missing",
};

const KIND_LABELS = {
  workflow: "ComfyUI 工作流",
  preset: "内置预设",
  config: "配置模板",
};

export function templateModeLabel(template, mode) {
  return template.modeLabels?.[mode] ?? FALLBACK_MODE_LABELS[mode] ?? mode;
}

function formatDefaults(defaults) {
  const facts = [];
  if (Number.isFinite(defaults?.steps)) {
    facts.push(`${defaults.steps} 步`);
  }
  if (Number.isFinite(defaults?.cfgScale)) {
    facts.push(`CFG ${defaults.cfgScale}`);
  }
  if (Number.isFinite(defaults?.width) && Number.isFinite(defaults?.height)) {
    facts.push(`${defaults.width} × ${defaults.height}`);
  }
  return facts;
}

function buildTemplateCard(template, selection, handlers) {
  const card = create("article", "workflow-template-card");
  card.dataset.templateId = template.id;
  card.dataset.channel = template.channel;
  card.dataset.family = template.family;
  card.dataset.modes = template.modes.join(",");
  card.setAttribute("role", "listitem");

  card.append(create("h4", "workflow-template-title", template.title));

  const status = template.availability ?? { status: "needs-files", label: "需要配置", message: "" };
  const badges = create("div", "workflow-template-badges");
  badges.append(badge(template.channelLabel, "channel"));
  if (template.family && template.family !== template.title) {
    badges.append(badge(template.family, "used"));
  }
  badges.append(badge(KIND_LABELS[template.kind] ?? "模板", "used"));
  badges.append(badge(status.label ?? "需要配置", STATUS_KINDS[status.status] ?? "missing", status.message ?? ""));
  card.append(badges);

  if (template.description) {
    card.append(create("p", "workflow-template-desc", template.description));
  }

  const modeRow = create("div", "workflow-template-modes");
  modeRow.setAttribute("role", "group");
  modeRow.setAttribute("aria-label", `生成模式：${template.title}`);
  if (template.modes.length === 1) {
    modeRow.classList.add("single");
  }
  const modeButtons = new Map();
  let useButton = null;

  const syncMode = (mode) => {
    if (!template.modes.includes(mode)) {
      return;
    }
    selection.mode = mode;
    for (const [key, button] of modeButtons) {
      const active = key === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    if (useButton !== null) {
      useButton.setAttribute("aria-label", `使用模板：${template.title}（${templateModeLabel(template, mode)}）`);
    }
  };

  for (const mode of template.modes) {
    const button = create("button", "chip workflow-mode-chip", templateModeLabel(template, mode));
    button.type = "button";
    button.dataset.mode = mode;
    button.addEventListener("click", () => syncMode(mode));
    modeButtons.set(mode, button);
    modeRow.append(button);
  }
  card.append(modeRow);

  const facts = create("div", "workflow-template-facts");
  for (const fact of formatDefaults(template.defaults)) {
    facts.append(create("span", "", fact));
  }
  const capabilities = template.capabilities ?? {};
  if (capabilities.supportsReference === true && Number(capabilities.referenceLimit) > 0) {
    facts.append(create("span", "", `参考图 ${capabilities.referenceLimit} 张`));
  }
  if (capabilities.supportsInpaint === true) {
    facts.append(create("span", "", "支持蒙版"));
  }
  if (Number(capabilities.loraLimit) > 0) {
    facts.append(create("span", "", `LoRA ${capabilities.loraLimit}`));
  }
  if (facts.childElementCount > 0) {
    card.append(facts);
  }

  if (status.status !== "ready" && typeof status.message === "string" && status.message !== "") {
    const missing = create("p", "workflow-template-missing", status.message);
    missing.title = status.message;
    card.append(missing);
  }

  const actions = create("div", "workflow-template-actions");
  useButton = makeButton("使用模板", "primary small workflow-template-use", async () => {
    if (useButton.disabled) {
      return;
    }
    useButton.disabled = true;
    const original = useButton.textContent;
    useButton.textContent = "正在准备…";
    try {
      await handlers.onUse(template, selection.mode);
    } finally {
      if (useButton.isConnected) {
        useButton.disabled = false;
        useButton.textContent = original;
      }
    }
  });
  useButton.dataset.templateUse = template.id;
  actions.append(useButton);
  if (template.kind === "workflow" && typeof template.workflow === "string" && template.workflow !== "") {
    const isUserWorkflow = template.source === "user";
    const editButton = makeButton(
      isUserWorkflow ? "编辑工作流" : "复制并编辑",
      "ghost small workflow-template-edit",
      async () => {
        if (editButton.disabled) {
          return;
        }
        editButton.disabled = true;
        try {
          const workflowName = template.workflows?.[selection.mode] ?? template.workflow;
          if (isUserWorkflow) {
            await handlers.onEditWorkflow?.(template, selection.mode, workflowName);
          } else {
            await handlers.onCopyEdit?.(template, selection.mode, workflowName);
          }
        } finally {
          if (editButton.isConnected) {
            editButton.disabled = false;
          }
        }
      },
    );
    editButton.dataset.templateCopyEdit = template.id;
    if (isUserWorkflow) {
      editButton.title = "在编辑器中修改这个工作流";
    } else {
      editButton.title = "复制为我的工作流并打开编辑器";
    }
    actions.append(editButton);
  }
  if (template.kind === "workflow") {
    actions.append(create("span", "workflow-template-action-note", "带入模型、工作流与默认参数"));
  } else if (template.kind === "preset") {
    actions.append(create("span", "workflow-template-action-note", "带入模型、模式与默认参数"));
  } else {
    actions.append(create("span", "workflow-template-action-note", "打开自定义模型配置"));
  }
  card.append(actions);

  syncMode(selection.mode);
  return { card, syncMode };
}

function uniqueValues(items, key) {
  const map = new Map();
  for (const item of items) {
    const value = item[key];
    if (typeof value !== "string" || value === "") {
      continue;
    }
    const current = map.get(value) ?? { value, label: value, count: 0 };
    current.count += 1;
    if (key === "channel") {
      current.label = item.channelLabel || value;
    }
    map.set(value, current);
  }
  return [...map.values()];
}

function templateSearchText(template) {
  return [
    template.title,
    template.family,
    template.channelLabel,
    template.description,
    ...(template.tags ?? []),
    ...(template.modes ?? []).map((mode) => templateModeLabel(template, mode)),
     template.presetId ?? "",
     template.source === "user" ? "我的工作流" : "",
     ...(template.workflows ? Object.values(template.workflows) : []),
   ].filter((value) => typeof value === "string" && value !== "").join(" ").toLowerCase();
}

export function buildTemplatesSection(templates, handlers) {
  const section = create("section", "workflow-section workflow-templates-section");
  section.setAttribute("aria-labelledby", "workflowTemplatesTitle");

  const head = create("div", "workflow-section-head");
  const heading = create("div", "workflow-section-heading");
  const title = create("h3", "", "模型模板");
  title.id = "workflowTemplatesTitle";
  heading.append(
    title,
    create(
      "p",
      "hint",
      "覆盖 ComfyUI 工作流、各推理通道的内置模型与我的工作流。先选择模式，再点击「使用模板」自动带入模型与参数；自己的模型没有专属模板时，可从通用模板开始。",
    ),
  );
  const resultCount = create("span", "workflow-filter-count");
  resultCount.setAttribute("role", "status");
  resultCount.setAttribute("aria-live", "polite");
  head.append(heading, resultCount);
  section.append(head);

  let channelFilter = "all";

  const filters = create("div", "workflow-filters");
  const searchRow = create("div", "workflow-filter-row");
  const searchLabel = create("label", "workflow-filter-field workflow-filter-search");
  searchLabel.append(create("span", "field-label", "搜索模板"));
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索模型、系列、通道或模式";
  search.setAttribute("aria-label", "搜索工作流模板");
  searchLabel.append(search);
  searchRow.append(searchLabel);
  filters.append(searchRow);

  const channelRow = create("div", "workflow-filter-row");
  const channelGroup = create("div", "workflow-filter-chips");
  channelGroup.setAttribute("role", "group");
  channelGroup.setAttribute("aria-label", "按通道筛选模板");
  const channelButtons = new Map();
  const channels = uniqueValues(templates, "channel");
  const makeChannelButton = (value, label, count) => {
    const button = create("button", "chip workflow-filter-chip", `${label} ${count}`);
    button.type = "button";
    button.dataset.channel = value;
    const active = value === channelFilter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.addEventListener("click", () => {
      channelFilter = value;
      for (const [key, item] of channelButtons) {
        const nextActive = key === value;
        item.classList.toggle("active", nextActive);
        item.setAttribute("aria-pressed", String(nextActive));
      }
      applyFilters();
    });
    channelButtons.set(value, button);
    return button;
  };
  channelGroup.append(makeChannelButton("all", "全部通道", templates.length));
  for (const channel of channels) {
    channelGroup.append(makeChannelButton(channel.value, channel.label, channel.count));
  }
  channelRow.append(channelGroup);
  filters.append(channelRow);

  const selectRow = create("div", "workflow-filter-row workflow-filter-selects");
  const familyField = create("label", "workflow-filter-field");
  familyField.append(create("span", "field-label", "模型系列"));
  const familySelect = create("select");
  familySelect.setAttribute("aria-label", "按模型系列筛选模板");
  const allFamilies = create("option", "", "全部系列");
  allFamilies.value = "all";
  familySelect.append(allFamilies);
  const families = uniqueValues(templates, "family").sort((left, right) => left.value.localeCompare(right.value, "zh-Hans-CN"));
  for (const family of families) {
    const option = create("option", "", `${family.label}（${family.count}）`);
    option.value = family.value;
    familySelect.append(option);
  }
  familyField.append(familySelect);
  selectRow.append(familyField);

  const modeField = create("label", "workflow-filter-field");
  modeField.append(create("span", "field-label", "生成模式"));
  const modeSelect = create("select");
  modeSelect.setAttribute("aria-label", "按生成模式筛选模板");
  for (const [value, label] of [
    ["all", "全部模式"],
    ["generations", FALLBACK_MODE_LABELS.generations],
    ["edits", FALLBACK_MODE_LABELS.edits],
    ["inpaint", FALLBACK_MODE_LABELS.inpaint],
  ]) {
    const option = create("option", "", label);
    option.value = value;
    modeSelect.append(option);
  }
  modeField.append(modeSelect);
  selectRow.append(modeField);

  const reset = makeButton("清除筛选", "ghost small workflow-filter-reset", () => {
    search.value = "";
    familySelect.value = "all";
    modeSelect.value = "all";
    channelFilter = "all";
    for (const [key, item] of channelButtons) {
      const active = key === "all";
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    }
    applyFilters();
  });
  reset.hidden = true;
  selectRow.append(reset);
  filters.append(selectRow);
  section.append(filters);

  const grid = create("div", "workflow-template-grid");
  grid.setAttribute("role", "list");
  grid.setAttribute("aria-label", "模型模板列表");
  section.append(grid);

  const empty = create("p", "resource-empty workflow-template-empty", "没有匹配的模板。试试调整搜索或筛选条件。");
  empty.hidden = true;
  section.append(empty);

  const entries = templates.map((template) => {
    const selection = { mode: template.mode };
    const built = buildTemplateCard(template, selection, handlers);
    grid.append(built.card);
    return {
      template,
      selection,
      card: built.card,
      syncMode: built.syncMode,
      searchText: templateSearchText(template),
    };
  });

  function applyFilters() {
    const keyword = search.value.trim().toLowerCase();
    const family = familySelect.value;
    const mode = modeSelect.value;
    let visible = 0;
    for (const entry of entries) {
      const matchesKeyword = keyword === "" || entry.searchText.includes(keyword);
      const matchesChannel = channelFilter === "all" || entry.template.channel === channelFilter;
      const matchesFamily = family === "all" || entry.template.family === family;
      const matchesMode = mode === "all" || entry.template.modes.includes(mode);
      const show = matchesKeyword && matchesChannel && matchesFamily && matchesMode;
      entry.card.hidden = !show;
      if (show) {
        visible += 1;
      }
    }
    resultCount.textContent = `显示 ${visible} / ${templates.length} 个模板`;
    empty.hidden = visible > 0;
    reset.hidden = !(keyword !== "" || channelFilter !== "all" || family !== "all" || mode !== "all");
  }

  search.addEventListener("input", applyFilters);
  familySelect.addEventListener("change", applyFilters);
  modeSelect.addEventListener("change", () => {
    const mode = modeSelect.value;
    if (mode !== "all") {
      for (const entry of entries) {
        if (entry.template.modes.includes(mode)) {
          entry.syncMode(mode);
        }
      }
    }
    applyFilters();
  });
  applyFilters();

  return section;
}
