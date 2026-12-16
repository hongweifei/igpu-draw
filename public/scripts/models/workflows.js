// 模型页签中的 ComfyUI 工作流库：导入、检查、详情、下载、复制、替换与删除。

import { getJson, postJson } from "../core/api.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { formatBytes } from "../core/format.js";
import { badge, statusText } from "./shared.js";
import { modelState } from "./state.js";

function reloadWorkflowLibrary() {
  document.dispatchEvent(new CustomEvent("workflows-changed"));
}

export async function loadWorkflowItems() {
  const payload = await getJson("/api/workflows");
  modelState.workflows = Array.isArray(payload.items) ? payload.items : [];
  return modelState.workflows;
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

function buildWorkflowDetail(workflow) {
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

export function buildWorkflowLibrary() {
  const body = create("div", "workflow-library");
  body.append(
    create(
      "p",
      "hint resource-form-note",
      "支持 ComfyUI 的 API 格式工作流；常见 KSampler、提示词、尺寸、模型加载、参考图与蒙版节点会自动绑定。通用检查点工作流默认隐藏。",
    ),
  );

  const toolbar = create("div", "workflow-toolbar");
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索工作流";
  search.setAttribute("aria-label", "搜索工作流");
  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.accept = ".json,application/json";
  fileInput.hidden = true;
  const importButton = makeButton("导入工作流", "primary small", () => fileInput.click());
  const builtinToggle = create("label", "workflow-builtin-toggle");
  const builtinCheckbox = create("input");
  builtinCheckbox.type = "checkbox";
  builtinToggle.append(builtinCheckbox, create("span", "", "显示内置工作流"));
  toolbar.append(search, builtinToggle, importButton);
  body.append(toolbar, fileInput);

  const list = create("div", "workflow-list");
  const empty = create(
    "p",
    "resource-empty",
    "还没有导入工作流。通用检查点工作流默认隐藏，勾选“显示内置工作流”即可查看。",
  );
  list.append(empty);
  const workflows = modelState.workflows ?? [];
  for (const workflow of workflows) {
    const entry = create("div", "workflow-entry");
    entry.dataset.name = workflow.name.toLowerCase();
    entry.dataset.source = workflow.source;
    const row = create("div", "resource-file workflow-item");
    const copy = create("div", "resource-file-copy");
    copy.append(create("strong", "", workflow.name));
    copy.append(
      badge(workflow.source === "builtin" ? "内置" : "导入", workflow.source === "builtin" ? "channel" : "custom"),
    );
    if (workflow.valid !== true) {
      copy.append(badge("无效", "missing"));
    }
    const bindings = workflow.bindings?.bindings ?? [];
    const inputs = workflow.bindings?.inputs ?? [];
    const meta = [
      `${workflow.nodes ?? 0} 个节点`,
      bindings.length > 0 ? bindings.join(" · ") : "没有模型绑定",
      inputs.length > 0 ? `${inputs.length} 个变量` : "",
      formatBytes(workflow.bytes ?? 0),
      workflow.updatedAt === null ? "" : new Date(workflow.updatedAt).toLocaleString(),
    ].filter((value) => value !== "").join(" · ");
    copy.append(create("span", "resource-meta", meta));
    if (workflow.valid !== true && workflow.error) {
      copy.append(create("span", "resource-meta danger-text", workflow.error));
    }
    row.append(copy);

    const actions = create("div", "workflow-actions");
    const detail = buildWorkflowDetail(workflow);
    const view = makeButton("详情", "ghost tiny", () => void detail.toggle());
    actions.append(view);
    actions.append(makeButton("下载", "ghost tiny", async () => {
      try {
        const payload = await getJson(`/api/workflows/${encodeURIComponent(workflow.name)}`);
        downloadWorkflow(payload);
      } catch (error) {
        statusText(`下载工作流失败：${error.message}`);
      }
    }));
    actions.append(makeButton("复制", "ghost tiny", async (event) => {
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
    list.append(entry);
  }
  body.append(list);

  const applyFilter = () => {
    const keyword = search.value.trim().toLowerCase();
    let visible = 0;
    for (const entry of list.querySelectorAll(".workflow-entry")) {
      const matchesSearch = keyword === "" || entry.dataset.name.includes(keyword);
      const matchesSource = builtinCheckbox.checked || entry.dataset.source !== "builtin";
      entry.hidden = !matchesSearch || !matchesSource;
      if (!entry.hidden) {
        visible += 1;
      }
    }
    empty.hidden = visible > 0;
  };
  search.addEventListener("input", applyFilter);
  builtinCheckbox.addEventListener("change", applyFilter);
  applyFilter();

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

  return body;
}



