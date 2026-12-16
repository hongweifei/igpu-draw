// 我的工作流：ComfyUI API 工作流的导入、检查、下载、复制、替换与删除。

import { getJson, postJson } from "../core/api.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { formatBytes } from "../core/format.js";
import { badge, statusText } from "../models/shared.js";

function reloadWorkflowLibrary() {
  document.dispatchEvent(new CustomEvent("workflows-changed"));
}

async function importWorkflowFile(file, name = file.name, replace = false) {
  const parsed = JSON.parse(await file.text());
  return postJson("/api/workflows/import", { name, workflow: parsed, replace });
}

function downloadWorkflow(detail) {
  const blob = new Blob(
    [`${JSON.stringify({ meta: detail.meta, workflow: detail.workflow }, null, 2)}\n`],
    { type: "application/json" },
  );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = detail.name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function templateUsageMap(templates) {
  const usage = new Map();
  for (const template of templates ?? []) {
    const names = new Set();
    if (typeof template.workflow === "string") {
      names.add(template.workflow);
    }
    for (const name of Object.values(template.workflows ?? {})) {
      if (typeof name === "string") {
        names.add(name);
      }
    }
    for (const name of names) {
      const list = usage.get(name) ?? [];
      if (!list.includes(template.title)) {
        list.push(template.title);
      }
      usage.set(name, list);
    }
  }
  return usage;
}

function buildWorkflowDetail(workflow, usageTitles) {
  const panel = create("div", "workflow-detail");
  panel.hidden = true;
  const toggle = async (force) => {
    const show = force ?? panel.hidden;
    panel.hidden = !show;
    if (!show || panel.dataset.loaded === "true") {
      return;
    }
    panel.replaceChildren(create("p", "hint", "正在读取工作流…"));
    try {
      const detail = await getJson(`/api/workflows/${encodeURIComponent(workflow.name)}`);
      const facts = create("div", "workflow-facts");
      facts.append(
        create("span", "", `${String(detail.nodes ?? 0)} 个节点`),
        create("span", "", detail.valid === true ? "校验通过" : `校验失败：${detail.error ?? "未知错误"}`),
        create("span", "", formatBytes(detail.bytes ?? 0)),
      );
      if (usageTitles.length > 0) {
        facts.append(create("span", "", `用于模板：${usageTitles.join("、")}`));
      }
      const bindings = detail.bindings?.bindings ?? [];
      if (bindings.length > 0) {
        facts.append(create("span", "", `绑定：${bindings.join(" · ")}`));
      }
      const inputs = detail.bindings?.inputs ?? [];
      if (inputs.length > 0) {
        facts.append(create("span", "", `变量：${inputs.join(" · ")}`));
      }
      const pre = create("pre", "workflow-json", JSON.stringify({ meta: detail.meta, workflow: detail.workflow }, null, 2));
      panel.replaceChildren(facts, pre);
      panel.dataset.loaded = "true";
    } catch (error) {
      panel.replaceChildren(create("p", "resource-empty", `工作流读取失败：${error.message}`));
    }
  };
  return { panel, toggle };
}

function buildWorkflowEntry(workflow, usageTitles) {
  const entry = create("div", "workflow-entry");
  entry.dataset.name = workflow.name.toLowerCase();
  entry.dataset.source = workflow.source;
  entry.dataset.search = [
    workflow.name,
    ...usageTitles,
    ...(workflow.bindings?.bindings ?? []),
    workflow.source === "builtin" ? "内置工作流" : "我的导入",
  ].join(" ").toLowerCase();

  const row = create("div", "resource-file workflow-item");
  const copy = create("div", "resource-file-copy");
  const title = usageTitles.length > 0
    ? `${usageTitles[0]}${usageTitles.length > 1 ? ` 等 ${usageTitles.length} 个模板` : ""}`
    : workflow.name;
  copy.append(create("strong", "", title));
  if (usageTitles.length > 0) {
    copy.append(create("span", "workflow-filename", workflow.name));
  }
  const badges = create("div", "resource-tags");
  badges.append(badge(workflow.source === "builtin" ? "内置工作流" : "我的导入", workflow.source === "builtin" ? "channel" : "custom"));
  if (workflow.valid !== true) {
    badges.append(badge("无效", "missing"));
  }
  copy.append(badges);
  const bindings = workflow.bindings?.bindings ?? [];
  const inputs = workflow.bindings?.inputs ?? [];
  const meta = [
    `${workflow.nodes ?? 0} 个节点`,
    bindings.length > 0 ? bindings.join(" · ") : "没有模型绑定",
    inputs.length > 0 ? `${inputs.length} 个变量` : "",
    formatBytes(workflow.bytes ?? 0),
    workflow.updatedAt === null || workflow.updatedAt === undefined ? "" : new Date(workflow.updatedAt).toLocaleString(),
  ].filter((value) => value !== "").join(" · ");
  copy.append(create("span", "resource-meta", meta));
  if (workflow.valid !== true && workflow.error) {
    copy.append(create("span", "resource-meta danger-text", workflow.error));
  }
  row.append(copy);

  const actions = create("div", "workflow-actions");
  const detail = buildWorkflowDetail(workflow, usageTitles);
  actions.append(makeButton("详情", "ghost tiny", () => void detail.toggle()));
  actions.append(makeButton("下载", "ghost tiny", async () => {
    try {
      const payload = await getJson(`/api/workflows/${encodeURIComponent(workflow.name)}`);
      downloadWorkflow(payload);
    } catch (error) {
      statusText(`下载工作流失败：${error.message}`);
    }
  }));
  actions.append(makeButton(workflow.source === "builtin" ? "复制为我的" : "复制", "ghost tiny", async (event) => {
    event.currentTarget.disabled = true;
    try {
      const created = await postJson("/api/workflows/copy", { name: workflow.name });
      showToast("工作流已复制", { detail: created.name, kind: "success" });
      reloadWorkflowLibrary();
    } catch (error) {
      event.currentTarget.disabled = false;
      statusText(`复制工作流失败：${error.message}`);
    }
  }));

  if (workflow.source === "user") {
    const replaceInput = create("input");
    replaceInput.type = "file";
    replaceInput.accept = ".json,application/json";
    replaceInput.hidden = true;
    const replace = makeButton("替换", "ghost tiny", () => replaceInput.click());
    replaceInput.addEventListener("change", async () => {
      const file = replaceInput.files?.[0];
      if (file === undefined) {
        return;
      }
      replace.disabled = true;
      try {
        await importWorkflowFile(file, workflow.name, true);
        replaceInput.value = "";
        showToast("工作流已替换", { detail: workflow.name, kind: "success" });
        reloadWorkflowLibrary();
      } catch (error) {
        replace.disabled = false;
        statusText(`替换工作流失败：${error.message}`);
      }
    });
    actions.append(replace, replaceInput);
    actions.append(makeButton("删除", "ghost tiny danger-text", () => {
      if (!window.confirm(`删除工作流？\n\n${workflow.name}\n\n使用它的自定义模型将无法生成，直到重新绑定工作流。`)) {
        return;
      }
      postJson("/api/workflows/delete", { name: workflow.name })
        .then(async () => {
          showToast("工作流已删除", { detail: workflow.name, kind: "info" });
          reloadWorkflowLibrary();
        })
        .catch((error) => statusText(`删除工作流失败：${error.message}`));
    }));
  }
  row.append(actions);
  entry.append(row, detail.panel);
  return entry;
}

export function buildWorkflowLibrary(workflows, { templates = [] } = {}) {
  const section = create("section", "workflow-section workflow-library-section");
  section.setAttribute("aria-labelledby", "myWorkflowsTitle");

  const head = create("div", "workflow-section-head");
  const heading = create("div", "workflow-section-heading");
  const title = create("h3", "", "我的工作流");
  title.id = "myWorkflowsTitle";
  const userCount = workflows.filter((workflow) => workflow.source === "user").length;
  const builtinCount = workflows.length - userCount;
  heading.append(
    title,
    create(
      "p",
      "hint",
      "管理 ComfyUI API 工作流文件：导入、查看、下载、复制、替换与删除。内置工作流文件供上方模板使用，默认显示，复制为我的工作流后可以自由修改。",
    ),
  );
  const count = create("span", "workflow-filter-count", `${userCount} 个导入 · ${builtinCount} 个内置`);
  head.append(heading, count);
  section.append(head);

  let sourceFilter = "all";

  const toolbar = create("div", "workflow-toolbar");
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索工作流名称或模板";
  search.setAttribute("aria-label", "搜索工作流");
  const sourceGroup = create("div", "workflow-filter-chips");
  sourceGroup.setAttribute("role", "group");
  sourceGroup.setAttribute("aria-label", "按工作流来源筛选");
  const sourceButtons = new Map();
  const makeSourceButton = (value, label, total) => {
    const button = create("button", "chip workflow-filter-chip", `${label} ${total}`);
    button.type = "button";
    button.dataset.source = value;
    const active = value === "all";
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.addEventListener("click", () => {
      sourceFilter = value;
      for (const [key, item] of sourceButtons) {
        const nextActive = key === value;
        item.classList.toggle("active", nextActive);
        item.setAttribute("aria-pressed", String(nextActive));
      }
      applyFilters();
    });
    sourceButtons.set(value, button);
    return button;
  };
  sourceGroup.append(makeSourceButton("all", "全部", workflows.length));
  sourceGroup.append(makeSourceButton("user", "我的导入", userCount));
  sourceGroup.append(makeSourceButton("builtin", "内置工作流文件", builtinCount));
  toolbar.append(search, sourceGroup);

  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.accept = ".json,application/json";
  fileInput.hidden = true;
  const importButton = makeButton("导入工作流", "primary small", () => fileInput.click());
  toolbar.append(importButton, fileInput);
  section.append(toolbar);

  const usage = templateUsageMap(templates);
  const entries = workflows.map((workflow) => {
    const entry = buildWorkflowEntry(workflow, usage.get(workflow.name) ?? []);
    return { workflow, entry };
  });

  const userList = create("div", "workflow-list");
  const builtinList = create("div", "workflow-list");
  const userGroup = create("div", "workflow-group");
  const builtinGroup = create("div", "workflow-group");
  const userGroupHead = create("div", "workflow-group-head");
  userGroupHead.append(create("h4", "", "我的导入"), create("span", "counter", `${userCount} 个`));
  const builtinGroupHead = create("div", "workflow-group-head");
  builtinGroupHead.append(create("h4", "", "内置工作流文件"), create("span", "counter", `${builtinCount} 个`));
  userGroup.append(userGroupHead, userList);
  builtinGroup.append(builtinGroupHead, builtinList);
  for (const { workflow, entry } of entries) {
    if (workflow.source === "user") {
      userList.append(entry);
    } else {
      builtinList.append(entry);
    }
  }
  section.append(userGroup, builtinGroup);

  const empty = create(
    "p",
    "resource-empty workflow-library-empty",
    workflows.length === 0
      ? "还没有工作流。导入 ComfyUI 导出的 API 格式 JSON，或直接使用上方模型模板。"
      : "没有匹配的工作流。",
  );
  empty.hidden = workflows.length > 0;
  section.append(empty);

  function applyFilters() {
    const keyword = search.value.trim().toLowerCase();
    let visible = 0;
    let visibleUser = 0;
    let visibleBuiltin = 0;
    for (const { workflow, entry } of entries) {
      const matchesSearch = keyword === "" || entry.dataset.search.includes(keyword);
      const matchesSource = sourceFilter === "all" || workflow.source === sourceFilter;
      const show = matchesSearch && matchesSource;
      entry.hidden = !show;
      if (show) {
        visible += 1;
        if (workflow.source === "user") {
          visibleUser += 1;
        } else {
          visibleBuiltin += 1;
        }
      }
    }
    userGroup.hidden = visibleUser === 0;
    builtinGroup.hidden = visibleBuiltin === 0;
    empty.hidden = visible > 0;
    empty.textContent = workflows.length === 0
      ? "还没有工作流。导入 ComfyUI 导出的 API 格式 JSON，或直接使用上方模型模板。"
      : "没有匹配的工作流。";
  }
  search.addEventListener("input", applyFilters);
  applyFilters();

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (file === undefined) {
      return;
    }
    importButton.disabled = true;
    statusText(`正在导入工作流：${file.name}`);
    try {
      try {
        await importWorkflowFile(file);
      } catch (error) {
        if (!error.message.includes("工作流已存在")) {
          throw error;
        }
        if (!window.confirm(`工作流 ${file.name} 已存在，替换它吗？`)) {
          return;
        }
        await importWorkflowFile(file, file.name, true);
      }
      fileInput.value = "";
      showToast("工作流已导入", { detail: file.name, kind: "success" });
      statusText(`工作流已导入：${file.name}`);
      reloadWorkflowLibrary();
    } catch (error) {
      statusText(`导入工作流失败：${error.message}`);
      showToast("工作流导入失败", { detail: error.message, kind: "error" });
    } finally {
      importButton.disabled = false;
    }
  });

  return section;
}
