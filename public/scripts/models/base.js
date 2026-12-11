// 模型页签：模型、运行方式、模型文件与装载状态。

import { getJson, postJson } from "../api.js";
import { el, setStatus } from "../dom.js";
import { openEnginePanel } from "../engines.js";
import { loadModelById } from "../generator.js";
import { unloadAll as unloadModels } from "../status.js";
import { state } from "../store.js";
import { showToast } from "../toast.js";
import { create, makeButton } from "../ui.js";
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

function buildPresetActions(preset) {
  const row = create("div", "resource-preset-actions");
  if (presetLoaded(preset)) {
    row.append(badge("已装载", "ready"));
    row.append(
      makeButton("卸载", "ghost tiny", (event) => {
        unloadPresetFromManager(preset, event.currentTarget);
      }),
    );
  } else {
    const missing = preset.requirements.filter((item) => !item.present).length;
    const unavailable = preset.npu !== true && preset.rootAvailable !== true;
    const ready = preset.ready === true;
    const load = makeButton("装载", "ghost tiny", () => {
      loadPresetFromManager(preset);
    });
    if (!ready) {
      load.disabled = true;
      load.title = preset.npu
        ? "先在引擎面板准备 VigenFlow 权重"
        : unavailable
          ? "模型目录不可用"
          : `缺少 ${missing} 个权重文件`;
    }
    row.append(load);
  }
  if (preset.custom === true) {
    row.append(makeButton("编辑", "ghost tiny", () => {
      void openCustomEditor(preset.id);
    }));
    row.append(makeButton("删除", "ghost tiny danger-text", () => {
      void deleteCustomPreset(preset);
    }));
  }
  row.append(makeButton("参数", "ghost tiny", () => {
    openModelSettings(preset.id);
  }));
  return row;
}

function buildPreset(preset, sources, modelLabel) {
  const card = create("article", "resource-preset");
  const head = create("div", "resource-preset-head");
  const variant = variantLabel(preset);
  const title = variant === modelLabel ? "默认运行方式" : variant;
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
  head.append(
    badge(
      preset.npu
        ? preset.weightsReady === true ? "权重就绪" : "权重缺失"
        : unavailable ? "模型目录缺失" : missing === 0 ? "就绪" : `缺少 ${missing} 个`,
      preset.npu
        ? preset.weightsReady === true ? "ready" : "missing"
        : unavailable ? "missing" : missing === 0 ? "ready" : "missing",
    ),
  );
  card.append(head);
  if (preset.note !== "") {
    card.append(create("p", "hint", preset.note));
  }

  if (preset.npu) {
    const row = create("div", "resource-requirement");
    const copy = create("div", "resource-requirement-copy");
    copy.append(create("span", "resource-role", "VigenFlow 权重"));
    copy.append(create("span", "resource-path", "由 prepare_base 工具准备"));
    row.append(copy);
    const open = makeButton("引擎面板", "ghost tiny", () => {
      hideModelManager();
      void openEnginePanel();
    });
    row.append(open, buildPresetActions(preset));
    card.append(row);
    return card;
  }

  for (const requirement of preset.requirements) {
    card.append(buildRequirement(requirement, sources));
  }
  card.append(buildPresetActions(preset));
  return card;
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

function buildWorkflowSection() {
  const details = create("details", "resource-install");
  details.dataset.install = "workflows";
  details.append(create("summary", "", "ComfyUI 工作流"));
  const body = create("div", "workflow-library");
  body.append(
    create(
      "p",
      "hint resource-form-note",
      "支持 ComfyUI 的 API 格式工作流；常见 KSampler、提示词、尺寸、模型加载、参考图与蒙版节点会自动绑定。",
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
  toolbar.append(search, importButton);
  body.append(toolbar, fileInput);

  const list = create("div", "workflow-list");
  const workflows = modelState.workflows ?? [];
  if (workflows.length === 0) {
    list.append(create("p", "resource-empty", "还没有可用工作流。"));
  }
  for (const workflow of workflows) {
    const entry = create("div", "workflow-entry");
    entry.dataset.name = workflow.name.toLowerCase();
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
        await loadBase();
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
          await loadBase();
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
            await loadBase();
          })
          .catch((error) => statusText(`删除工作流失败：${error.message}`));
      }));
    }
    row.append(actions);
    entry.append(row, detail.panel);
    list.append(entry);
  }
  body.append(list);

  search.addEventListener("input", () => {
    const keyword = search.value.trim().toLowerCase();
    for (const entry of list.querySelectorAll(".workflow-entry")) {
      entry.hidden = keyword !== "" && !entry.dataset.name.includes(keyword);
    }
  });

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
      await loadBase();
    } catch (error) {
      statusText(`导入工作流失败：${error.message}`);
      showToast("工作流导入失败", { detail: error.message, kind: "error" });
    } finally {
      importButton.disabled = false;
    }
  });

  details.append(body);
  return details;
}

function sourceMap() {
  return new Map((modelState.baseView?.sources ?? []).map((source) => [source.id, source]));
}

export function renderBase() {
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
  const models = groupModels(modelState.baseView.presets);
  const customCount = modelState.baseView.presets.filter((preset) => preset.custom === true).length;
  const rootLabels = allRoots.map((root) => root.label).join(" · ");
  el.modelBody.append(
    summary(
      `${models.length} 个模型 · ${presetCount} 种运行方式 · ${count} 个模型文件 · ${formatBytes(totalBytes)}`,
      [
        customCount > 0 ? `其中 ${customCount} 个自定义运行方式` : "",
        rootLabels,
        loadedCount > 0 ? `已装载 ${loadedCount} 种` : "未装载模型",
      ].filter((value) => value !== "").join(" · "),
    ),
  );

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
  const workflows = makeButton("工作流", "ghost small", () => focusInstall("workflows"));
  workflows.title = "导入、查看、下载、复制或替换 ComfyUI 工作流";
  toolbar.append(workflows);
  el.modelBody.append(toolbar);

  el.modelBody.append(buildImportInstall(allRoots));
  el.modelBody.append(buildRepositoryInstall(allRoots));
  el.modelBody.append(buildCustomInstall(allRoots));
  el.modelBody.append(buildWorkflowSection());

  el.modelBody.append(sectionTitle("模型", "每个模型可以挂多种运行方式；权重缺失时不能装载"));
  const modelList = create("div", "resource-models");
  for (const model of models) {
    const box = create("section", "resource-model");
    const modelHead = create("div", "resource-model-head");
    modelHead.append(create("strong", "", model.label));
    modelHead.append(create("span", "resource-meta", `${model.variants.length} 种运行方式`));
    box.append(modelHead);
    const grid = create("div", "resource-presets");
    for (const preset of model.variants) {
      grid.append(buildPreset(preset, sources, model.label));
    }
    box.append(grid);
    modelList.append(box);
  }
  el.modelBody.append(modelList);

  el.modelBody.append(sectionTitle("模型文件", "工作台与 ComfyUI 分别管理"));
  for (const root of allRoots) {
    el.modelBody.append(buildRootSection(root));
  }

}


export async function loadBase() {
  const ticket = ++modelState.baseRequest;
  statusText("正在读取模型清单…");
  try {
    const [payload, workflowPayload] = await Promise.all([
      getJson("/api/models"),
      getJson("/api/workflows"),
    ]);
    if (ticket !== modelState.baseRequest) {
      return;
    }
    modelState.baseView = payload;
    modelState.workflows = Array.isArray(workflowPayload.items) ? workflowPayload.items : [];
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
