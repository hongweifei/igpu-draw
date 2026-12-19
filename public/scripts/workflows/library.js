// 我的工作流：创建、编辑、重命名、复制、校验、下载、替换与删除 ComfyUI API 工作流。

import { getJson, postJson } from "../core/api.js";
import { isMobileWeChat, triggerFileDownload } from "../core/download.js";
import { showToast } from "../core/toast.js";
import { openWeChatDownload } from "../results/wechat-download.js";
import { create, makeButton } from "../core/ui.js";
import { formatBytes } from "../core/format.js";
import { isAdmin } from "../core/session.js";
import { badge, statusText } from "../models/shared.js";
import { openWorkflowEditor, openWorkflowRename } from "./editor.js";

const FALLBACK_CHANNEL_LABELS = {
  comfyui: "ComfyUI",
  "sd-cpp": "stable-diffusion.cpp",
  thenoise: "TheNoise",
  npu: "VigenFlow（NPU）",
  ryzenai: "Ryzen AI",
  openvino: "OpenVINO",
  generic: "通用",
};

const FALLBACK_MODE_LABELS = {
  generations: "文生图",
  edits: "图生图",
  inpaint: "局部重绘",
};

function reloadWorkflowLibrary() {
  document.dispatchEvent(new CustomEvent("workflows-changed"));
}

function reportFeedback(feedback) {
  document.dispatchEvent(new CustomEvent("workflow-feedback", { detail: feedback }));
}

async function importWorkflowFile(file, name = file.name, replace = false) {
  const parsed = JSON.parse(await file.text());
  return postJson("/api/workflows/import", { name, workflow: parsed, replace });
}

function downloadWorkflow(detail) {
  const url = `/api/workflows/${encodeURIComponent(detail.name)}/download`;
  if (isMobileWeChat()) {
    openWeChatDownload({
      kind: "file",
      url,
      fileName: detail.name,
      title: "下载工作流",
    });
    return;
  }
  triggerFileDownload(url, detail.name);
}

function templateUsageMap(templates) {
  const usage = new Map();
  for (const template of templates ?? []) {
    if (template.source === "user") {
      continue;
    }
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

function labelsForModes(modes, modeOptions) {
  const map = new Map((modeOptions ?? []).map((item) => [item.value, item.label]));
  return (modes ?? []).map((mode) => map.get(mode) ?? FALLBACK_MODE_LABELS[mode] ?? mode);
}

function channelLabel(channel, channelOptions) {
  return (channelOptions ?? []).find((item) => item.value === channel)?.label
    ?? FALLBACK_CHANNEL_LABELS[channel]
    ?? channel
    ?? "";
}

function usageLines(workflow, usageTitles) {
  const usedTemplates = Array.isArray(workflow.usedBy?.templates)
    ? workflow.usedBy.templates.filter((item) => item.source !== "user")
    : [];
  const templates = usedTemplates.length > 0
    ? usedTemplates.map((item) => item.title)
    : usageTitles;
  const models = Array.isArray(workflow.usedBy?.models) ? workflow.usedBy.models : [];
  const lines = [];
  if (templates.length > 0) {
    lines.push(`用于模板：${templates.join("、")}`);
  }
  if (models.length > 0) {
    lines.push(`被自定义模型使用：${models.map((item) => `${item.label}${item.fields?.length ? `（${item.fields.join("、")}）` : ""}`).join("、")}`);
  }
  if (lines.length === 0) {
    lines.push("未被模板或自定义模型使用");
  }
  return lines;
}

function buildWorkflowDetail(workflow, usageTitles, options) {
  const panel = create("div", "workflow-detail");
  panel.hidden = true;

  const render = (detail) => {
    panel.replaceChildren();
    const metadata = detail.metadata ?? workflow.metadata ?? {};
    const facts = create("div", "workflow-facts");
    const channel = channelLabel(metadata.channel ?? "comfyui", options.channels);
    facts.append(create("span", "", `标题：${metadata.title || detail.name}`));
    if (metadata.family) {
      facts.append(create("span", "", `模型系列：${metadata.family}`));
    }
    if (channel) {
      facts.append(create("span", "", `通道：${channel}`));
    }
    const modeLabels = labelsForModes(metadata.modes ?? [], options.modes);
    if (modeLabels.length > 0) {
      facts.append(create("span", "", `模式：${modeLabels.join(" / ")}`));
    }
    if (Array.isArray(metadata.tags) && metadata.tags.length > 0) {
      facts.append(create("span", "", `标签：${metadata.tags.join("、")}`));
    }
    facts.append(
      create("span", "", `${String(detail.nodes ?? 0)} 个节点`),
      create("span", "", detail.valid === true ? "校验通过" : `校验失败：${detail.error ?? "未知错误"}`),
      create("span", "", formatBytes(detail.bytes ?? 0)),
    );
    if (detail.updatedAt !== null && detail.updatedAt !== undefined) {
      facts.append(create("span", "", `更新于 ${new Date(detail.updatedAt).toLocaleString()}`));
    }
    panel.append(facts);
    if (metadata.description) {
      panel.append(create("p", "workflow-detail-desc", metadata.description));
    }
    const used = usageLines(detail, usageTitles);
    const usageBox = create("div", "workflow-detail-usage");
    for (const line of used) {
      usageBox.append(create("span", "", line));
    }
    panel.append(usageBox);
    const bindings = detail.bindings?.bindings ?? [];
    if (bindings.length > 0) {
      panel.append(create("p", "hint", `模型绑定：${bindings.join(" · ")}`));
    }
    const inputs = detail.bindings?.inputs ?? [];
    if (inputs.length > 0) {
      panel.append(create("p", "hint", `变量：${inputs.join(" · ")}`));
    }
    const warnings = detail.validation?.warnings ?? detail.warnings ?? [];
    if (warnings.length > 0) {
      const warnBox = create("div", "workflow-detail-warnings");
      warnBox.append(create("strong", "", "校验提示"));
      const list = create("ul");
      for (const warning of warnings) {
        list.append(create("li", "", warning));
      }
      warnBox.append(list);
      panel.append(warnBox);
    }
    const pre = create("pre", "workflow-json", JSON.stringify({ metadata: detail.metadata, meta: detail.meta, workflow: detail.workflow }, null, 2));
    panel.append(pre);
  };

  let forceReload = false;
  const toggle = async (force, { reload = false } = {}) => {
    const show = force ?? panel.hidden;
    panel.hidden = !show;
    if (!show) {
      return null;
    }
    if (reload) {
      forceReload = true;
    }
    if (!forceReload && panel.dataset.loaded === "true") {
      return null;
    }
    panel.replaceChildren(create("p", "hint", "正在读取工作流…"));
    try {
      const detail = await getJson(`/api/workflows/${encodeURIComponent(workflow.name)}`);
      render(detail);
      panel.dataset.loaded = "true";
      forceReload = false;
      return detail;
    } catch (error) {
      panel.replaceChildren(create("p", "resource-empty", `工作流读取失败：${error.message}`));
      return null;
    }
  };
  return { panel, toggle };
}

function buildWorkflowEntry(workflow, usageTitles, options) {
  const metadata = workflow.metadata ?? {};
  const entry = create("div", "workflow-entry");
  entry.dataset.name = workflow.name.toLowerCase();
  entry.dataset.source = workflow.source;
  const modeLabels = labelsForModes(metadata.modes ?? [], options.modes);
  const channel = channelLabel(metadata.channel ?? "comfyui", options.channels);
  const models = workflow.usedBy?.models ?? [];
  entry.dataset.search = [
    workflow.name,
    metadata.title,
    metadata.description,
    metadata.family,
    metadata.channel,
    channel,
    ...(metadata.tags ?? []),
    ...modeLabels,
    ...usageTitles,
    ...models.map((item) => `${item.label} ${item.fields?.join(" ")}`),
    ...(workflow.bindings?.bindings ?? []),
    ...(workflow.bindings?.inputs ?? []),
    workflow.source === "builtin" ? "内置工作流" : "我的工作流",
  ].filter((value) => typeof value === "string" && value !== "").join(" ").toLowerCase();

  const row = create("div", "resource-file workflow-item");
  const copy = create("div", "resource-file-copy");
  const mainTitle = workflow.source === "user"
    ? (metadata.title || workflow.name)
    : usageTitles.length > 0
      ? `${usageTitles[0]}${usageTitles.length > 1 ? ` 等 ${usageTitles.length} 个模板` : ""}`
      : metadata.title || workflow.name;
  copy.append(create("strong", "", mainTitle));
  if (workflow.source === "user" && metadata.title && metadata.title !== workflow.name) {
    copy.append(create("span", "workflow-filename", workflow.name));
  } else if (workflow.source === "builtin" && usageTitles.length > 0) {
    copy.append(create("span", "workflow-filename", workflow.name));
  }
  const badges = create("div", "resource-tags");
  badges.append(badge(workflow.source === "builtin" ? "内置工作流" : "我的工作流", workflow.source === "builtin" ? "channel" : "custom"));
  if (channel) {
    badges.append(badge(channel, "used"));
  }
  if (metadata.family) {
    badges.append(badge(metadata.family, "used"));
  }
  for (const label of modeLabels) {
    badges.append(badge(label, "used"));
  }
  if (models.length > 0) {
    badges.append(badge(`被 ${models.length} 个模型使用`, "used"));
  }
  if (workflow.valid !== true) {
    badges.append(badge("无效", "missing"));
  }
  copy.append(badges);
  if (metadata.description) {
    copy.append(create("p", "workflow-desc", metadata.description));
  }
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
  const usage = create("span", "resource-meta workflow-usage");
  usage.textContent = usageLines(workflow, usageTitles).join("；");
  copy.append(usage);
  if (workflow.valid !== true && workflow.error) {
    copy.append(create("span", "resource-meta danger-text", workflow.error));
  }
  const message = create("span", "workflow-entry-message danger-text");
  message.hidden = true;
  message.setAttribute("role", "alert");
  copy.append(message);
  row.append(copy);

  const showMessage = (text) => {
    message.hidden = false;
    message.textContent = text;
    statusText(text);
  };
  const clearMessage = () => {
    message.hidden = true;
    message.textContent = "";
  };

  const admin = isAdmin();
  const guardAdmin = (button) => {
    if (!admin) {
      button.disabled = true;
      button.title = "工作流属于当前机器，只有管理员可以修改";
    }
    return button;
  };

  const actions = create("div", "workflow-actions");
  const detail = buildWorkflowDetail(workflow, usageTitles, options);

  const openEditor = async (editorOptions) => {
    clearMessage();
    try {
      await openWorkflowEditor({
        ...editorOptions,
        admin,
        scaffolds: options.scaffolds,
        channels: options.channels,
        modes: options.modes,
        onSaved: () => reloadWorkflowLibrary(),
      });
    } catch (error) {
      showMessage(`无法打开工作流编辑器：${error.message}`);
    }
  };

  const copyWorkflow = async ({ editAfter = false } = {}) => {
    clearMessage();
    try {
      const mainTitle = workflow.source === "user"
        ? (metadata.title || workflow.name.replace(/\.json$/i, ""))
        : usageTitles[0] ?? metadata.title ?? workflow.name.replace(/\.json$/i, "");
      const created = await postJson("/api/workflows/copy", {
        name: workflow.name,
        title: `${mainTitle} 副本`,
      });
      showToast(editAfter ? "已复制为我的工作流，正在打开编辑器" : "工作流已复制", {
        detail: created.name,
        kind: "success",
      });
      reloadWorkflowLibrary();
      if (editAfter) {
        await openWorkflowEditor({
          mode: "edit",
          name: created.name,
          admin,
          scaffolds: options.scaffolds,
          channels: options.channels,
          modes: options.modes,
          onSaved: () => reloadWorkflowLibrary(),
        });
      }
    } catch (error) {
      showMessage(`复制工作流失败：${error.message}`);
      reportFeedback({ kind: "error", title: "复制工作流失败", message: error.message });
    }
  };

  const validateWorkflow = async () => {
    clearMessage();
    const detailData = await detail.toggle(true, { reload: true });
    if (detailData === null) {
      return;
    }
    if (detailData.valid === true) {
      const count = detailData.validation?.warnings?.length ?? 0;
      showToast("工作流校验通过", {
        detail: count > 0 ? `${count} 条提示，详见详情` : `${detailData.nodes ?? 0} 个节点`,
        kind: "success",
      });
      statusText(`工作流校验通过：${detailData.name}`);
    } else {
      const errorText = detailData.error ?? "未知错误";
      showMessage(`校验失败：${errorText}`);
      showToast("工作流校验失败", { detail: errorText, kind: "error" });
    }
  };

  if (workflow.source === "user") {
    actions.append(guardAdmin(makeButton("编辑", "ghost tiny", () => {
      void openEditor({ mode: "edit", name: workflow.name });
    })));
    actions.append(guardAdmin(makeButton("重命名", "ghost tiny", () => {
      clearMessage();
      openWorkflowRename({
        workflow,
        admin,
        onRenamed: () => reloadWorkflowLibrary(),
      }).catch((error) => showMessage(`重命名失败：${error.message}`));
    })));
  } else {
    actions.append(guardAdmin(makeButton("复制并编辑", "ghost tiny", () => {
      void copyWorkflow({ editAfter: true });
    })));
  }

  actions.append(makeButton("校验", "ghost tiny", () => void validateWorkflow()));
  actions.append(makeButton("详情", "ghost tiny", () => void detail.toggle()));
  actions.append(makeButton("下载", "ghost tiny", async () => {
    try {
      const payload = await getJson(`/api/workflows/${encodeURIComponent(workflow.name)}`);
      downloadWorkflow(payload);
    } catch (error) {
      showMessage(`下载工作流失败：${error.message}`);
    }
  }));
  actions.append(guardAdmin(makeButton(workflow.source === "builtin" ? "复制为我的" : "复制", "ghost tiny", () => {
    void copyWorkflow({ editAfter: false });
  })));
  if (workflow.source === "user") {
    actions.append(guardAdmin(makeButton("复制并编辑", "ghost tiny", () => {
      void copyWorkflow({ editAfter: true });
    })));

    const replaceInput = create("input");
    replaceInput.type = "file";
    replaceInput.accept = ".json,application/json";
    replaceInput.hidden = true;
    const replace = makeButton("替换", "ghost tiny", () => replaceInput.click());
    guardAdmin(replace);
    replaceInput.addEventListener("change", async () => {
      const file = replaceInput.files?.[0];
      if (file === undefined) {
        return;
      }
      replace.disabled = true;
      clearMessage();
      try {
        await importWorkflowFile(file, workflow.name, true);
        replaceInput.value = "";
        showToast("工作流已替换", { detail: workflow.name, kind: "success" });
        reloadWorkflowLibrary();
      } catch (error) {
        replace.disabled = false;
        showMessage(`替换工作流失败：${error.message}`);
      }
    });
    actions.append(replace, replaceInput);

    actions.append(guardAdmin(makeButton("删除", "ghost tiny danger-text", () => {
      clearMessage();
      if (models.length > 0) {
        const names = models.map((item) => item.label).join("、");
        const text = `无法删除：工作流正被自定义模型使用（${names}）。请先在模型编辑中改绑其他工作流。`;
        showMessage(text);
        showToast("无法删除工作流", { detail: text, kind: "error" });
        return;
      }
      if (!window.confirm(`删除工作流？\n\n${metadata.title || workflow.name}（${workflow.name}）\n\n使用它的模板或模型将无法生成，直到重新绑定工作流。`)) {
        return;
      }
      postJson("/api/workflows/delete", { name: workflow.name })
        .then(() => {
          showToast("工作流已删除", { detail: workflow.name, kind: "info" });
          reloadWorkflowLibrary();
        })
        .catch((error) => {
          showMessage(`删除工作流失败：${error.message}`);
          showToast("删除工作流失败", { detail: error.message, kind: "error" });
        });
    })));
  }
  row.append(actions);
  entry.append(row, detail.panel);
  return entry;
}

export function buildWorkflowLibrary(workflows, {
  templates = [],
  scaffolds = [],
  channels = [],
  modes = [],
} = {}) {
  const admin = isAdmin();
  const options = { scaffolds, channels, modes };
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
      "创建工作流、从通用起步模板开始，或导入 ComfyUI 导出的 API 格式 JSON。保存后可用于任意自定义模型；内置工作流只读，可复制后编辑。重命名会自动更新引用它的自定义模型。",
    ),
  );
  const count = create("span", "workflow-filter-count", `${userCount} 个我的工作流 · ${builtinCount} 个内置`);
  head.append(heading, count);
  section.append(head);

  let sourceFilter = "all";

  const toolbar = create("div", "workflow-toolbar");
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索名称、说明、系列、标签或使用它的模型";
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
  sourceGroup.append(makeSourceButton("user", "我的工作流", userCount));
  sourceGroup.append(makeSourceButton("builtin", "内置工作流", builtinCount));
  toolbar.append(search, sourceGroup);

  const createButton = makeButton("新建工作流", "primary small", () => {
    void openWorkflowEditor({
      mode: "create",
      admin,
      scaffolds,
      channels,
      modes,
      onSaved: () => reloadWorkflowLibrary(),
    }).catch((error) => {
      reportFeedback({ kind: "error", title: "无法打开工作流编辑器", message: error.message });
    });
  });
  if (!admin) {
    createButton.disabled = true;
    createButton.title = "工作流属于当前机器，只有管理员可以创建";
  }
  toolbar.append(createButton);

  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.accept = ".json,application/json";
  fileInput.hidden = true;
  const importButton = makeButton("导入工作流", "ghost small", () => fileInput.click());
  if (!admin) {
    importButton.disabled = true;
    importButton.title = "工作流属于当前机器，只有管理员可以导入";
  }
  toolbar.append(importButton, fileInput);
  section.append(toolbar);

  const usage = templateUsageMap(templates);
  const entries = workflows.map((workflow) => {
    const builtinTemplates = Array.isArray(workflow.usedBy?.templates)
      ? workflow.usedBy.templates.filter((item) => item.source !== "user")
      : [];
    const titles = builtinTemplates.length > 0
      ? builtinTemplates.map((item) => item.title)
      : usage.get(workflow.name) ?? [];
    const entry = buildWorkflowEntry(workflow, titles, options);
    return { workflow, entry };
  });

  const userList = create("div", "workflow-list");
  const builtinList = create("div", "workflow-list");
  const userGroup = create("div", "workflow-group");
  const builtinGroup = create("div", "workflow-group");
  const userGroupHead = create("div", "workflow-group-head");
  userGroupHead.append(create("h4", "", "我的工作流"), create("span", "counter", `${userCount} 个`));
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
      ? "还没有工作流。点击「新建工作流」从通用模板开始，或导入 ComfyUI 导出的 API 格式 JSON。"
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
      ? "还没有工作流。点击「新建工作流」从通用模板开始，或导入 ComfyUI 导出的 API 格式 JSON。"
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
      reportFeedback({ kind: "error", title: "导入工作流失败", message: error.message });
    } finally {
      importButton.disabled = !admin;
    }
  });

  return section;
}
