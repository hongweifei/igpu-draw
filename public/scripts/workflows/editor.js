// 工作流编辑器：创建、编辑与重命名 ComfyUI API 工作流（模态对话框，可从工作流页或模型编辑器打开）。

import { getJson, postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { showToast } from "../core/toast.js";

const FALLBACK_CHANNELS = [
  { value: "comfyui", label: "ComfyUI" },
  { value: "sd-cpp", label: "stable-diffusion.cpp" },
  { value: "thenoise", label: "TheNoise" },
  { value: "npu", label: "VigenFlow（NPU）" },
  { value: "ryzenai", label: "Ryzen AI" },
  { value: "openvino", label: "OpenVINO" },
  { value: "generic", label: "通用" },
];

const FALLBACK_MODES = [
  { value: "generations", label: "文生图" },
  { value: "edits", label: "图生图" },
  { value: "inpaint", label: "局部重绘" },
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function looksLikeNodeWorkflow(value) {
  return isPlainObject(value)
    && Object.values(value).some((node) => isPlainObject(node) && typeof node.class_type === "string");
}

function formatDocument(meta, workflow) {
  return `${JSON.stringify({ meta, workflow }, null, 2)}\n`;
}

function tagsToText(tags) {
  return Array.isArray(tags) ? tags.join("，") : "";
}

function parseTags(text) {
  return String(text ?? "")
    .split(/[,，]+/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function topOverlay() {
  const nodes = [...document.querySelectorAll(".overlay:not([hidden])")];
  return nodes.length === 0 ? null : nodes[nodes.length - 1];
}

function buildField(labelText, control, hint = "", className = "") {
  const field = create("label", className === "" ? "field" : `field ${className}`);
  field.append(create("span", "field-label", labelText), control);
  if (hint !== "") {
    field.append(create("span", "hint", hint));
  }
  return field;
}

function parseJsonText(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") {
    throw new Error("请填写工作流 JSON，或在上方选择起步模板");
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new Error(`工作流 JSON 解析失败：${error.message}`);
  }
  if (Array.isArray(parsed) || (isPlainObject(parsed) && Array.isArray(parsed.nodes) && (Array.isArray(parsed.links) || isPlainObject(parsed.links)))) {
    throw new Error("请粘贴 ComfyUI 导出的 API 格式工作流，而不是界面格式（含 nodes/links）");
  }
  if (
    isPlainObject(parsed)
    && isPlainObject(parsed.workflow)
    && !looksLikeNodeWorkflow(parsed)
    && (parsed.meta === undefined || isPlainObject(parsed.meta))
  ) {
    return { workflow: parsed.workflow, meta: parsed.meta, wrapped: true };
  }
  if (!isPlainObject(parsed)) {
    throw new Error("工作流内容必须是 API 格式 JSON 对象");
  }
  return { workflow: parsed, meta: undefined, wrapped: false };
}

function renderValidationPanel(panel, result) {
  panel.hidden = false;
  panel.classList.toggle("valid", result.valid === true);
  panel.classList.toggle("error", result.valid !== true);
  panel.replaceChildren();

  const head = create("div", "workflow-editor-result-head");
  head.append(create("strong", "", result.valid === true ? "校验通过" : `校验失败：${result.error ?? result.errors?.[0] ?? "未知错误"}`));
  if (result.metaDerived === true) {
    head.append(create("span", "resource-badge used", "已自动推导绑定"));
  }
  panel.append(head);

  const errors = Array.isArray(result.errors) ? result.errors : [];
  if (errors.length > 1) {
    const list = create("ul", "workflow-editor-errors");
    for (const message of errors) {
      list.append(create("li", "", message));
    }
    panel.append(list);
  }

  if (result.valid === true && result.analysis !== null && typeof result.analysis === "object") {
    const analysis = result.analysis;
    const facts = create("div", "workflow-editor-facts");
    facts.append(create("span", "", `${analysis.nodeCount ?? 0} 个节点`));
    const bindings = result.bindings?.bindings ?? [];
    facts.append(create("span", "", bindings.length > 0 ? `绑定：${bindings.join(" · ")}` : "没有模型绑定"));
    const variables = analysis.requiredInputs?.variables ?? [];
    if (variables.length > 0) {
      facts.append(create("span", "", `变量：${variables.join(" · ")}`));
    }
    const required = [];
    if (analysis.requiredInputs?.prompt) required.push("提示词");
    if (analysis.requiredInputs?.negativePrompt) required.push("负向提示词");
    if (analysis.requiredInputs?.referenceImage) required.push("参考图");
    if (analysis.requiredInputs?.mask) required.push("蒙版");
    if (required.length > 0) {
      facts.append(create("span", "", `输入：${required.join("、")}`));
    }
    panel.append(facts);

    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (warnings.length > 0) {
      const box = create("div", "workflow-editor-warnings");
      box.append(create("strong", "", "提示"));
      const list = create("ul");
      for (const warning of warnings) {
        list.append(create("li", "", warning));
      }
      box.append(list);
      panel.append(box);
    }

    const metaDetails = create("details", "workflow-editor-details");
    metaDetails.append(create("summary", "", "查看 meta 绑定"));
    const metaPre = create("pre", "workflow-editor-json-preview", JSON.stringify(result.meta ?? {}, null, 2));
    metaDetails.append(metaPre);
    panel.append(metaDetails);

    if (Array.isArray(analysis.nodes) && analysis.nodes.length > 0) {
      const nodesDetails = create("details", "workflow-editor-details");
      nodesDetails.append(create("summary", "", `节点列表（${analysis.nodes.length}）`));
      const list = create("ul", "workflow-editor-node-list");
      for (const node of analysis.nodes) {
        list.append(create("li", "", `${node.id} · ${node.classType}`));
      }
      nodesDetails.append(list);
      panel.append(nodesDetails);
    }
  } else if (Array.isArray(result.warnings) && result.warnings.length > 0) {
    const box = create("div", "workflow-editor-warnings");
    box.append(create("strong", "", "提示"));
    const list = create("ul");
    for (const warning of result.warnings) {
      list.append(create("li", "", warning));
    }
    box.append(list);
    panel.append(box);
  }
}

function showPanelError(panel, message) {
  renderValidationPanel(panel, {
    valid: false,
    error: message,
    errors: [message],
    warnings: [],
    analysis: null,
    metaDerived: false,
  });
}

export async function openWorkflowEditor(options = {}) {
  const mode = options.mode === "edit" ? "edit" : "create";
  const isAdmin = options.admin !== false;
  let detail = null;
  let copyFrom = typeof options.copyFrom === "string" && options.copyFrom !== "" ? options.copyFrom : null;
  let editName = mode === "edit" && typeof options.name === "string" && options.name !== "" ? options.name : null;
  if (mode === "edit" && editName === null) {
    throw new Error("缺少要编辑的工作流名称");
  }

  let metaShape = {
    scaffolds: Array.isArray(options.scaffolds) ? options.scaffolds : null,
    channels: Array.isArray(options.channels) && options.channels.length > 0 ? options.channels : FALLBACK_CHANNELS,
    modes: Array.isArray(options.modes) && options.modes.length > 0 ? options.modes : FALLBACK_MODES,
  };

  try {
    if (editName !== null) {
      detail = await getJson(`/api/workflows/${encodeURIComponent(editName)}`);
      if (detail.source === "builtin") {
        // 内置工作流不可编辑：自动切换为复制后编辑。
        copyFrom = detail.name;
        editName = null;
      }
    } else if (copyFrom !== null) {
      detail = await getJson(`/api/workflows/${encodeURIComponent(copyFrom)}`);
    }
    if (metaShape.scaffolds === null || options.channels === undefined || options.modes === undefined) {
      const shape = await getJson("/api/workflows/scaffolds");
      metaShape = {
        scaffolds: metaShape.scaffolds ?? (Array.isArray(shape.items) ? shape.items : []),
        channels: Array.isArray(shape.channels) && shape.channels.length > 0 ? shape.channels : FALLBACK_CHANNELS,
        modes: Array.isArray(shape.modes) && shape.modes.length > 0 ? shape.modes : FALLBACK_MODES,
      };
    }
  } catch (error) {
    showToast("无法打开工作流编辑器", { detail: error.message, kind: "error" });
    throw error;
  }

  const effectiveMode = editName === null ? "create" : "edit";
  const scaffolds = metaShape.scaffolds ?? [];
  const channels = metaShape.channels;
  const modes = metaShape.modes;

  let overlay = null;
  let form = null;
  let fields = null;
  let resultPanel = null;
  let statusText = null;
  let saveButton = null;
  let scaffoldSelect = null;
  let scaffoldNote = null;
  let jsonTextarea = null;
  let initialSnapshot = null;
  let baselineText = "";
  let selectedScaffoldId = "";
  let forceDerive = false;
  let saving = false;
  let closed = false;
  let resolvePromise = null;

  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  function collectMetadata() {
    const checkedModes = modes
      .map((item) => item.value)
      .filter((value) => fields.modes.has(value) && fields.modes.get(value).checked);
    return {
      title: fields.title.value.trim(),
      description: fields.description.value.trim(),
      channel: fields.channel.value,
      family: fields.family.value.trim(),
      modes: checkedModes,
      tags: parseTags(fields.tags.value),
    };
  }

  function snapshot() {
    return JSON.stringify({ metadata: collectMetadata(), json: jsonTextarea.value });
  }

  function isDirty() {
    return initialSnapshot !== null && snapshot() !== initialSnapshot;
  }

  function resetBaseline() {
    initialSnapshot = snapshot();
    baselineText = jsonTextarea.value;
  }

  function setStatus(text) {
    if (statusText !== null) {
      statusText.textContent = text;
    }
  }

  function applyScaffold(scaffoldId) {
    const scaffold = scaffolds.find((item) => item.id === scaffoldId) ?? null;
    selectedScaffoldId = scaffold === null ? "" : scaffold.id;
    forceDerive = false;
    if (scaffold === null) {
      jsonTextarea.value = "";
      fields.title.value = "";
      fields.description.value = "";
      fields.family.value = "";
      fields.tags.value = "";
      fields.channel.value = "comfyui";
      for (const [key, control] of fields.modes) {
        control.checked = key === "generations";
      }
    } else {
      jsonTextarea.value = formatDocument(scaffold.meta, scaffold.workflow);
      const info = scaffold.metadata ?? {};
      fields.title.value = info.title ?? scaffold.title ?? "";
      fields.description.value = info.description ?? scaffold.description ?? "";
      fields.family.value = info.family ?? scaffold.family ?? "";
      fields.tags.value = tagsToText(info.tags ?? scaffold.tags ?? []);
      fields.channel.value = info.channel ?? scaffold.channel ?? "comfyui";
      const scaffoldModes = Array.isArray(info.modes) ? info.modes : scaffold.modes;
      for (const [key, control] of fields.modes) {
        control.checked = Array.isArray(scaffoldModes) && scaffoldModes.includes(key);
      }
    }
    if (scaffoldNote !== null) {
      scaffoldNote.textContent = scaffold === null
        ? "粘贴 ComfyUI 导出的 API 格式 JSON（节点对象）。也可以粘贴包含 meta 与 workflow 的完整文档。"
        : `已载入「${scaffold.title}」。可以直接修改 JSON，或先保存再微调。`;
    }
    resetBaseline();
    hideResult();
  }

  function hideResult() {
    if (resultPanel !== null) {
      resultPanel.hidden = true;
      resultPanel.replaceChildren();
      resultPanel.classList.remove("valid", "error");
    }
  }

  function currentValidationBody() {
    const parsed = parseJsonText(jsonTextarea.value);
    const metadata = collectMetadata();
    const body = { workflow: parsed.workflow, metadata };
    if (parsed.wrapped && parsed.meta !== undefined && !forceDerive) {
      body.meta = parsed.meta;
    } else if (forceDerive) {
      body.meta = null;
      body.deriveMeta = true;
    }
    return { parsed, body, key: JSON.stringify(body) };
  }

  async function runValidate({ quiet = false } = {}) {
    let body;
    try {
      body = currentValidationBody();
    } catch (error) {
      if (resultPanel !== null) {
        showPanelError(resultPanel, error.message);
      }
      if (!quiet) {
        setStatus(error.message);
      }
      return null;
    }
    if (!quiet) {
      setStatus("正在校验工作流…");
    }
    try {
      const result = await postJson("/api/workflows/validate", body.body);
      if (closed) {
        return result;
      }
      renderValidationPanel(resultPanel, result);
      if (!quiet) {
        setStatus(result.valid === true ? "校验通过" : `校验失败：${result.error ?? "请查看错误信息"}`);
      }
      return result;
    } catch (error) {
      if (closed) {
        return null;
      }
      showPanelError(resultPanel, `校验请求失败：${error.message}`);
      if (!quiet) {
        setStatus(`校验请求失败：${error.message}`);
      }
      return null;
    }
  }

  function close(result) {
    if (closed) {
      return;
    }
    closed = true;
    document.removeEventListener("keydown", onKeydown, true);
    if (overlay !== null) {
      overlay.hidden = true;
      overlay.remove();
    }
    overlay = null;
    resolvePromise(result ?? null);
  }

  function tryClose(result = null) {
    if (saving) {
      return;
    }
    if (isDirty() && !window.confirm("有未保存的工作流更改，确定关闭吗？")) {
      return;
    }
    close(result);
  }

  function onKeydown(event) {
    if (event.key === "Escape" && overlay !== null && topOverlay() === overlay) {
      event.preventDefault();
      event.stopPropagation();
      tryClose();
    }
  }

  function setError(message) {
    showPanelError(resultPanel, message);
    setStatus(message);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (!isAdmin) {
      setError("工作流属于当前机器，只有管理员可以创建或修改。");
      return;
    }
    const metadata = collectMetadata();
    if (metadata.title === "") {
      setError("请填写工作流标题");
      fields.title.focus();
      return;
    }
    if (metadata.modes.length === 0) {
      setError("请至少选择一种支持的生成模式");
      return;
    }
    let parsed;
    try {
      parsed = parseJsonText(jsonTextarea.value);
    } catch (error) {
      setError(error.message);
      jsonTextarea.focus();
      return;
    }

    const payload = { metadata };
    const textChanged = jsonTextarea.value.trim() !== baselineText.trim();

    if (effectiveMode === "edit") {
      payload.name = editName;
      if (textChanged || forceDerive) {
        payload.workflow = parsed.workflow;
        if (parsed.wrapped && parsed.meta !== undefined && !forceDerive) {
          payload.meta = parsed.meta;
        } else if (forceDerive) {
          payload.meta = null;
          payload.deriveMeta = true;
        }
      }
    } else if (copyFrom !== null && !textChanged && !forceDerive) {
      payload.copyFrom = copyFrom;
    } else if (copyFrom === null && selectedScaffoldId !== "" && !textChanged && !forceDerive) {
      payload.scaffold = selectedScaffoldId;
    } else {
      payload.workflow = parsed.workflow;
      if (parsed.wrapped && parsed.meta !== undefined && !forceDerive) {
        payload.meta = parsed.meta;
      } else if (forceDerive) {
        payload.meta = null;
        payload.deriveMeta = true;
      }
    }

    saving = true;
    saveButton.disabled = true;
    if (scaffoldSelect !== null) {
      scaffoldSelect.disabled = true;
    }
    setStatus("正在保存工作流…");
    try {
      const saved = effectiveMode === "edit"
        ? await postJson("/api/workflows/update", payload)
        : await postJson("/api/workflows/create", payload);
      setStatus("工作流已保存");
      saving = false;
      close(saved);
      document.dispatchEvent(new CustomEvent("workflows-changed"));
      showToast(effectiveMode === "edit" ? "工作流已更新" : "工作流已创建", {
        detail: saved.metadata?.title ? `${saved.metadata.title}（${saved.name}）` : saved.name,
        kind: "success",
      });
      if (typeof options.onSaved === "function") {
        try {
          await options.onSaved(saved);
        } catch (error) {
          console.error("工作流保存回调失败", error);
        }
      }
    } catch (error) {
      saving = false;
      saveButton.disabled = false;
      if (scaffoldSelect !== null) {
        scaffoldSelect.disabled = false;
      }
      setError(error.message);
    }
  }

  // ---- 构建界面 ----
  overlay = create("div", "overlay");
  overlay.id = "workflowEditorOverlay";
  const modal = create("div", "modal workflow-editor-modal");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "workflowEditorTitle");
  overlay.append(modal);

  const head = create("div", "modal-head");
  const headCopy = create("div");
  const titleId = "workflowEditorTitle";
  const heading = create(
    "h3",
    "",
    effectiveMode === "edit"
      ? "编辑工作流"
      : copyFrom !== null
        ? "复制并编辑工作流"
        : "新建工作流",
  );
  heading.id = titleId;
  const hint = create(
    "p",
    "hint",
    effectiveMode === "edit"
      ? `修改名称、说明、标签或 API 工作流 JSON；保存后引用它的自定义模型会继续使用当前文件名。${detail?.name ? `当前文件：${detail.name}` : ""}`
      : copyFrom !== null
        ? `内置工作流保持只读；保存后会创建为我的工作流副本（来源：${detail?.name ?? copyFrom}）。`
        : "从通用起步模板开始，或直接粘贴 ComfyUI 导出的 API 格式 JSON。没有专属模板的模型也可以在这里创建自己的工作流。",
  );
  headCopy.append(heading, hint);
  const closeButton = makeButton("×", "icon-button", () => tryClose());
  closeButton.setAttribute("aria-label", "关闭工作流编辑器");
  const headActions = create("div", "modal-actions");
  headActions.append(closeButton);
  head.append(headCopy, headActions);
  modal.append(head);

  form = create("form", "workflow-editor-form");
  form.noValidate = true;
  const body = create("div", "modal-body resource-body workflow-editor-body");

  // 基础信息
  const infoSection = create("section", "workflow-editor-section");
  const infoHead = create("div", "workflow-editor-section-head");
  infoHead.append(create("h4", "", "基础信息"));
  infoSection.append(infoHead);
  const grid = create("div", "workflow-editor-grid");

  const titleInput = create("input");
  titleInput.name = "title";
  titleInput.type = "text";
  titleInput.maxLength = 120;
  titleInput.required = true;
  titleInput.placeholder = "例如：我的 SDXL 人像工作流";
  titleInput.setAttribute("aria-label", "工作流名称");
  grid.append(buildField("名称", titleInput, "显示名称；创建时也用于生成默认文件名"));

  const channelSelect = create("select");
  channelSelect.name = "channel";
  channelSelect.setAttribute("aria-label", "工作流通道");
  for (const item of channels) {
    const option = create("option", "", item.label);
    option.value = item.value;
    channelSelect.append(option);
  }
  grid.append(buildField("通道", channelSelect, "主要使用的推理通道"));

  const familyInput = create("input");
  familyInput.name = "family";
  familyInput.type = "text";
  familyInput.maxLength = 80;
  familyInput.placeholder = "例如：SDXL、FLUX.1、通用组件";
  familyInput.setAttribute("aria-label", "模型系列");
  grid.append(buildField("模型系列", familyInput));

  const tagsInput = create("input");
  tagsInput.name = "tags";
  tagsInput.type = "text";
  tagsInput.placeholder = "例如：人像，SDXL，写实";
  tagsInput.setAttribute("aria-label", "工作流标签");
  grid.append(buildField("标签", tagsInput, "用逗号分隔，最多 12 个"));

  const descriptionInput = create("textarea");
  descriptionInput.name = "description";
  descriptionInput.rows = 2;
  descriptionInput.maxLength = 1000;
  descriptionInput.placeholder = "可选：说明这个工作流适用的模型与注意事项";
  descriptionInput.setAttribute("aria-label", "工作流说明");
  grid.append(buildField("说明", descriptionInput, "", "workflow-editor-field-wide"));

  const modeField = create("fieldset", "workflow-editor-modes workflow-editor-field-wide");
  modeField.append(create("legend", "", "支持的生成模式（至少选择一种）"));
  const modeControls = new Map();
  const modeRow = create("div", "workflow-editor-mode-row");
  for (const item of modes) {
    const label = create("label", "workflow-editor-mode");
    const checkbox = create("input");
    checkbox.type = "checkbox";
    checkbox.name = "mode";
    checkbox.value = item.value;
    label.append(checkbox, create("span", "", item.label));
    modeControls.set(item.value, checkbox);
    modeRow.append(label);
  }
  modeField.append(modeRow);
  grid.append(modeField);
  infoSection.append(grid);
  body.append(infoSection);

  // 起步模板（仅新建）
  if (effectiveMode === "create" && copyFrom === null) {
    const scaffoldSection = create("section", "workflow-editor-section");
    const scaffoldHead = create("div", "workflow-editor-section-head");
    scaffoldHead.append(create("h4", "", "从通用模板开始"));
    scaffoldSection.append(scaffoldHead);
    const scaffoldField = create("div", "workflow-editor-field");
    const label = create("label", "field-label", "起步模板");
    label.htmlFor = "workflowEditorScaffold";
    scaffoldSelect = create("select");
    scaffoldSelect.id = "workflowEditorScaffold";
    scaffoldSelect.name = "scaffold";
    for (const scaffold of scaffolds) {
      const option = create("option", "", scaffold.title);
      option.value = scaffold.id;
      scaffoldSelect.append(option);
    }
    const blankOption = create("option", "", "自定义 JSON（粘贴 API 格式工作流）");
    blankOption.value = "";
    scaffoldSelect.append(blankOption);
    scaffoldField.append(label, scaffoldSelect);
    scaffoldNote = create("p", "hint workflow-editor-scaffold-note", "");
    scaffoldField.append(scaffoldNote);
    scaffoldSection.append(scaffoldField);
    body.append(scaffoldSection);
  }

  // 工作流 JSON
  const jsonSection = create("section", "workflow-editor-section");
  const jsonHead = create("div", "workflow-editor-section-head");
  jsonHead.append(create("h4", "", "工作流 JSON（ComfyUI API 格式）"));
  const jsonHint = create(
    "p",
    "hint",
    "支持直接粘贴 ComfyUI「导出（API）」得到的节点对象，或包含 meta 与 workflow 的完整文档；保存前会校验节点、绑定与生成模式。",
  );
  jsonSection.append(jsonHead, jsonHint);
  const jsonActions = create("div", "workflow-editor-json-actions");
  const validateButton = makeButton("校验并分析", "ghost small", () => {
    void runValidate();
  });
  const deriveButton = makeButton("自动推导绑定", "ghost small", () => {
    forceDerive = true;
    void runValidate();
  });
  deriveButton.title = "根据采样器、提示词与加载器节点重新生成 meta 绑定";
  const jsonActionsHint = create("span", "hint", "修改 JSON 后点击校验可预览节点、输入与绑定");
  jsonActions.append(validateButton, deriveButton, jsonActionsHint);
  jsonTextarea = create("textarea", "workflow-editor-json");
  jsonTextarea.name = "workflowJson";
  jsonTextarea.rows = 14;
  jsonTextarea.spellcheck = false;
  jsonTextarea.setAttribute("aria-label", "ComfyUI API 格式工作流 JSON");
  jsonTextarea.placeholder = "{\n  \"1\": { \"class_type\": \"CheckpointLoaderSimple\", \"inputs\": { ... } }\n}";
  resultPanel = create("div", "workflow-editor-result");
  resultPanel.hidden = true;
  resultPanel.setAttribute("role", "status");
  resultPanel.setAttribute("aria-live", "polite");
  jsonSection.append(jsonActions, jsonTextarea, resultPanel);
  body.append(jsonSection);

  form.append(body);

  const foot = create("div", "modal-foot");
  statusText = create("span", "hint workflow-editor-status", effectiveMode === "edit" ? `正在编辑：${detail?.metadata?.title ?? editName}` : "新建工作流");
  statusText.setAttribute("role", "status");
  statusText.setAttribute("aria-live", "polite");
  const footActions = create("div", "modal-foot-actions");
  const cancelButton = makeButton("取消", "ghost small", () => tryClose());
  saveButton = create("button", "primary small", effectiveMode === "edit" ? "保存修改" : "创建工作流");
  saveButton.type = "submit";
  saveButton.disabled = !isAdmin;
  footActions.append(cancelButton, saveButton);
  foot.append(statusText, footActions);
  form.append(foot);
  modal.append(form);

  fields = {
    title: titleInput,
    channel: channelSelect,
    family: familyInput,
    tags: tagsInput,
    description: descriptionInput,
    modes: modeControls,
  };

  // 初始化字段
  if (detail !== null && copyFrom !== null) {
    const info = detail.metadata ?? {};
    fields.title.value = `${info.title || detail.name.replace(/\.json$/i, "")} 副本`;
    fields.description.value = info.description ?? "";
    fields.family.value = info.family ?? "";
    fields.tags.value = tagsToText(info.tags ?? []);
    fields.channel.value = channels.some((item) => item.value === info.channel) ? info.channel : "comfyui";
    const detailModes = Array.isArray(info.modes) ? info.modes : ["generations"];
    for (const [key, control] of modeControls) {
      control.checked = detailModes.includes(key);
    }
    jsonTextarea.value = formatDocument(detail.meta ?? {}, detail.workflow ?? {});
    baselineText = jsonTextarea.value;
    initialSnapshot = snapshot();
  } else if (effectiveMode === "edit" && detail !== null) {
    const info = detail.metadata ?? {};
    fields.title.value = info.title ?? detail.name.replace(/\.json$/i, "");
    fields.description.value = info.description ?? "";
    fields.family.value = info.family ?? "";
    fields.tags.value = tagsToText(info.tags ?? []);
    fields.channel.value = channels.some((item) => item.value === info.channel) ? info.channel : "comfyui";
    const detailModes = Array.isArray(info.modes) && info.modes.length > 0 ? info.modes : ["generations"];
    for (const [key, control] of modeControls) {
      control.checked = detailModes.includes(key);
    }
    jsonTextarea.value = formatDocument(detail.meta ?? {}, detail.workflow ?? {});
    baselineText = jsonTextarea.value;
    initialSnapshot = snapshot();
  } else {
    const preferred = typeof options.scaffoldId === "string" ? options.scaffoldId : "";
    const initialScaffold = scaffolds.find((item) => item.id === preferred)?.id
      ?? scaffolds[0]?.id
      ?? "";
    if (scaffoldSelect !== null) {
      scaffoldSelect.value = initialScaffold;
    }
    applyScaffold(initialScaffold);
  }

  if (scaffoldSelect !== null) {
    scaffoldSelect.addEventListener("change", () => {
      const next = scaffoldSelect.value;
      if (isDirty() && !window.confirm("更换起步模板会替换当前工作流 JSON 与基础信息，继续吗？")) {
        scaffoldSelect.value = selectedScaffoldId;
        return;
      }
      applyScaffold(next);
    });
  }

  jsonTextarea.addEventListener("input", () => {
    forceDerive = false;
    hideResult();
  });
  form.addEventListener("submit", (event) => {
    void handleSubmit(event);
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      tryClose();
    }
  });
  document.addEventListener("keydown", onKeydown, true);

  document.body.append(overlay);
  requestAnimationFrame(() => {
    if (!closed && topOverlay() === overlay) {
      titleInput.focus({ preventScroll: true });
    }
  });

  if (resultPanel !== null) {
    // 初次打开时静默校验，展示节点与绑定预览。
    void runValidate({ quiet: true });
  }

  return promise;
}

export async function openWorkflowRename({ workflow, admin = true, onRenamed } = {}) {
  if (workflow === null || typeof workflow !== "object" || typeof workflow.name !== "string") {
    throw new Error("缺少要重命名的工作流");
  }
  if (workflow.source === "builtin") {
    showToast("内置工作流不能重命名", { detail: "请先复制为我的工作流", kind: "warn" });
    return null;
  }
  const models = workflow.usedBy?.models ?? [];
  let overlay = null;
  let closed = false;
  let resolvePromise = null;
  let saving = false;
  let initial = null;
  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  overlay = create("div", "overlay");
  overlay.id = "workflowRenameOverlay";
  const modal = create("div", "modal workflow-editor-modal workflow-rename-modal");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "workflowRenameTitle");
  overlay.append(modal);

  const head = create("div", "modal-head");
  const headCopy = create("div");
  const heading = create("h3", "", "重命名工作流");
  heading.id = "workflowRenameTitle";
  const hint = create(
    "p",
    "hint",
    models.length > 0
      ? `修改文件名会自动更新 ${models.length} 个引用此工作流的自定义模型：${models.map((item) => item.label).join("、")}。`
      : "修改名称与文件名；没有自定义模型引用此工作流。重命名不会改变内置工作流。",
  );
  headCopy.append(heading, hint);
  const headActions = create("div", "modal-actions");
  const closeButton = makeButton("×", "icon-button", () => tryClose());
  closeButton.setAttribute("aria-label", "关闭重命名对话框");
  headActions.append(closeButton);
  head.append(headCopy, headActions);
  modal.append(head);

  const form = create("form", "workflow-editor-form");
  const body = create("div", "modal-body resource-body workflow-editor-body");
  const grid = create("div", "workflow-editor-grid");
  const titleInput = create("input");
  titleInput.type = "text";
  titleInput.name = "title";
  titleInput.maxLength = 120;
  titleInput.required = true;
  titleInput.value = workflow.metadata?.title ?? workflow.name.replace(/\.json$/i, "");
  titleInput.setAttribute("aria-label", "新的工作流名称");
  grid.append(buildField("名称", titleInput, "显示在模板库与我的工作流中", "workflow-editor-field-wide"));

  const nameInput = create("input");
  nameInput.type = "text";
  nameInput.name = "newName";
  nameInput.maxLength = 140;
  nameInput.value = workflow.name;
  nameInput.setAttribute("aria-label", "工作流文件名");
  grid.append(buildField("文件名", nameInput, "必须以 .json 结尾；修改后引用它的自定义模型会被同步更新", "workflow-editor-field-wide"));

  const note = create(
    "p",
    "hint workflow-editor-rename-note",
    models.length > 0
      ? `将同步更新：${models.map((item) => `${item.label}（${item.fields.join("、")}）`).join("；")}`
      : "当前没有自定义模型使用此工作流。",
  );
  body.append(grid, note);
  form.append(body);

  const errorBox = create("div", "workflow-editor-result error");
  errorBox.hidden = true;
  errorBox.setAttribute("role", "alert");
  body.append(errorBox);

  const foot = create("div", "modal-foot");
  const status = create("span", "hint workflow-editor-status", workflow.name);
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const footActions = create("div", "modal-foot-actions");
  const cancelButton = makeButton("取消", "ghost small", () => tryClose());
  const saveButton = create("button", "primary small", "保存重命名");
  saveButton.type = "submit";
  saveButton.disabled = !admin;
  footActions.append(cancelButton, saveButton);
  foot.append(status, footActions);
  form.append(foot);
  modal.append(form);

  initial = JSON.stringify({ title: titleInput.value, name: nameInput.value });

  function isDirty() {
    return JSON.stringify({ title: titleInput.value, name: nameInput.value }) !== initial;
  }

  function close(result) {
    if (closed) {
      return;
    }
    closed = true;
    document.removeEventListener("keydown", onKeydown, true);
    if (overlay !== null) {
      overlay.hidden = true;
      overlay.remove();
    }
    resolvePromise(result ?? null);
  }

  function tryClose(result = null) {
    if (saving) {
      return;
    }
    if (isDirty() && !window.confirm("有未保存的重命名更改，确定关闭吗？")) {
      return;
    }
    close(result);
  }

  function onKeydown(event) {
    if (event.key === "Escape" && overlay !== null && topOverlay() === overlay) {
      event.preventDefault();
      event.stopPropagation();
      tryClose();
    }
  }

  function showError(message) {
    errorBox.hidden = false;
    errorBox.replaceChildren(create("strong", "", `重命名失败：${message}`));
    status.textContent = message;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (!admin) {
      showError("工作流属于当前机器，只有管理员可以重命名。");
      return;
    }
    const title = titleInput.value.trim();
    const newName = nameInput.value.trim();
    if (title === "") {
      showError("请填写新的工作流名称");
      titleInput.focus();
      return;
    }
    if (newName === "" || !newName.endsWith(".json")) {
      showError("工作流文件名必须以 .json 结尾");
      nameInput.focus();
      return;
    }
    saving = true;
    saveButton.disabled = true;
    status.textContent = "正在重命名工作流…";
    try {
      const renamed = await postJson("/api/workflows/rename", {
        name: workflow.name,
        title,
        newName,
      });
      saving = false;
      close(renamed);
      document.dispatchEvent(new CustomEvent("workflows-changed"));
      const updatedCount = Array.isArray(renamed.updatedModels) ? renamed.updatedModels.length : 0;
      showToast("工作流已重命名", {
        detail: updatedCount > 0 ? `${renamed.name}；已更新 ${updatedCount} 个自定义模型` : renamed.name,
        kind: "success",
      });
      if (typeof onRenamed === "function") {
        try {
          await onRenamed(renamed);
        } catch (error) {
          console.error("重命名回调失败", error);
        }
      }
    } catch (error) {
      saving = false;
      saveButton.disabled = false;
      showError(error.message);
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      tryClose();
    }
  });
  document.addEventListener("keydown", onKeydown, true);
  document.body.append(overlay);
  requestAnimationFrame(() => {
    if (!closed && topOverlay() === overlay) {
      titleInput.focus({ preventScroll: true });
      titleInput.select();
    }
  });
  return promise;
}
