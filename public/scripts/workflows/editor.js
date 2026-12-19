// 工作流编辑器：面向普通用户的表单式编辑（简易设置），并保留折叠的高级 JSON 操作。
// 模态对话框，可从工作流页或模型编辑器打开；重命名对话框保持原有行为。

import { getJson, postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { showToast } from "../core/toast.js";
import {
  CLIP_TYPE_SUGGESTIONS,
  GENERATION_MODES,
  MODEL_BINDINGS,
  MODEL_TYPES,
  PARAM_FIELDS,
  SAMPLER_SUGGESTIONS,
  SCHEDULER_SUGGESTIONS,
  applyPreservedValues,
  cloneValue,
  describeStages,
  detectPromptNode,
  detectSampler,
  formatDocument,
  inferModelType,
  isPlainObject,
  modesFromMeta,
  normalizeModelOptionPath,
  parseJsonText,
  parseTags,
  readParamValue,
  resolveModelTarget,
  resolveParamTargets,
  scaffoldIdFor,
  scaffoldSpecFromId,
  summarizeBindings,
  tagsToText,
  writeModelValue,
  writeNodeInput,
  writeParamValue,
} from "./editor-model.js";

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

function fillDatalist(list, values) {
  const fragment = document.createDocumentFragment();
  for (const value of values) {
    const option = document.createElement("option");
    option.value = value;
    fragment.append(option);
  }
  list.replaceChildren(fragment);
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
  const willCreateNew = editName === null && copyFrom === null;

  const metaShape = {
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
    if (
      metaShape.scaffolds === null
      || options.channels === undefined
      || options.modes === undefined
      || (editName === null && copyFrom === null && metaShape.scaffolds.length === 0)
    ) {
      const shape = await getJson("/api/workflows/scaffolds");
      if (!Array.isArray(metaShape.scaffolds) || metaShape.scaffolds.length === 0) {
        metaShape.scaffolds = Array.isArray(shape.items) ? shape.items : [];
      }
      if (options.channels === undefined && Array.isArray(shape.channels) && shape.channels.length > 0) {
        metaShape.channels = shape.channels;
      }
      if (options.modes === undefined && Array.isArray(shape.modes) && shape.modes.length > 0) {
        metaShape.modes = shape.modes;
      }
    }
  } catch (error) {
    showToast("无法打开工作流编辑器", { detail: error.message, kind: "error" });
    throw error;
  }

  const effectiveMode = editName === null ? "create" : "edit";
  const scaffolds = metaShape.scaffolds ?? [];
  const channels = metaShape.channels;
  const modes = metaShape.modes;
  const isNewFromScaffold = effectiveMode === "create" && copyFrom === null;
  const hasExistingWorkflow = detail !== null
    && isPlainObject(detail.workflow)
    && Object.keys(detail.workflow).length > 0;

  let overlay = null;
  let form = null;
  let fields = null;
  let resultPanel = null;
  let statusText = null;
  let saveButton = null;
  let dirtyHint = null;
  let messagePanel = null;
  let contentSection = null;
  let contentHost = null;
  let contentSubHint = null;
  let friendlyValidation = null;
  let advancedDetails = null;
  let modeField = null;
  let jsonTextarea = null;
  let saving = false;
  let closed = false;
  let jsonDirty = false;
  let validationTimer = null;
  let resolvePromise = null;
  let currentWorkflow = {};
  let currentMeta = {};
  let initialWorkflow = {};
  let initialMeta = {};
  let initialSnapshot = null;
  let modelType = "checkpoint";
  let generationMode = "generations";
  let selectedScaffoldId = "";
  let lastScaffoldDefaults = null;
  let friendlyValidationResult = null;
  let modelSuggestions = { checkpoint: [], unet: [], clip: [], clip2: [], vae: [] };
  let suggestionsRequested = false;
  let datalistEntries = [];
  let datalistSeq = 0;

  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  // ---- 状态与同步 ----

  function collectMetadata() {
    const checkedModes = modes
      .map((item) => item.value)
      .filter((value) => fields.modes.has(value) && fields.modes.get(value).checked);
    const channel = fields.channel.value;
    let selectedModes = checkedModes;
    if (isNewFromScaffold && channel === "comfyui") {
      selectedModes = [generationMode];
    }
    return {
      title: fields.title.value.trim(),
      description: fields.description.value.trim(),
      channel,
      family: fields.family.value.trim(),
      modes: selectedModes,
      tags: parseTags(fields.tags.value),
    };
  }

  function setModeCheckboxes(list) {
    const active = Array.isArray(list) ? list : [];
    for (const [key, control] of fields.modes) {
      control.checked = active.includes(key);
    }
  }

  function syncModeFieldVisibility() {
    if (modeField === null) {
      return;
    }
    modeField.hidden = isNewFromScaffold && fields.channel.value === "comfyui";
  }

  function snapshot() {
    return JSON.stringify({
      metadata: collectMetadata(),
      workflow: currentWorkflow,
      meta: currentMeta,
      json: jsonDirty ? jsonTextarea.value : null,
    });
  }

  function isDirty() {
    return initialSnapshot !== null && snapshot() !== initialSnapshot;
  }

  function resetBaseline() {
    initialSnapshot = snapshot();
  }

  function documentChanged() {
    return JSON.stringify({ workflow: currentWorkflow, meta: currentMeta })
      !== JSON.stringify({ workflow: initialWorkflow, meta: initialMeta });
  }

  function updateDirty() {
    if (dirtyHint !== null) {
      dirtyHint.hidden = !isDirty();
    }
  }

  function setStatus(text) {
    if (statusText !== null) {
      statusText.textContent = text;
    }
  }

  function hideResult() {
    if (resultPanel !== null) {
      resultPanel.hidden = true;
      resultPanel.replaceChildren();
      resultPanel.classList.remove("valid", "error");
    }
  }

  function hideMessage() {
    if (messagePanel !== null) {
      messagePanel.hidden = true;
      messagePanel.replaceChildren();
      messagePanel.classList.remove("valid", "error");
    }
  }

  function showMessage(message, kind = "error") {
    if (messagePanel === null) {
      return;
    }
    messagePanel.hidden = false;
    messagePanel.classList.toggle("error", kind === "error");
    messagePanel.classList.toggle("valid", kind !== "error");
    messagePanel.replaceChildren(create("strong", "", message));
    messagePanel.setAttribute("role", kind === "error" ? "alert" : "status");
  }

  function setError(message) {
    showMessage(message, "error");
    showPanelError(resultPanel, message);
    setStatus(message);
  }

  function syncJsonFromState({ hideResultPanel = false } = {}) {
    if (jsonTextarea === null) {
      return;
    }
    jsonTextarea.value = formatDocument(currentMeta, currentWorkflow);
    jsonDirty = false;
    if (hideResultPanel) {
      hideResult();
    }
    updateDirty();
  }

  function onFriendlyEdit() {
    hideMessage();
    syncJsonFromState({ hideResultPanel: true });
  }

  function updateFriendlyValidation(result) {
    friendlyValidationResult = result ?? null;
    if (friendlyValidation === null) {
      return;
    }
    friendlyValidation.replaceChildren();
    if (result === null) {
      friendlyValidation.hidden = true;
      friendlyValidation.className = "workflow-editor-friendly-status";
      return;
    }
    friendlyValidation.hidden = fields.channel.value !== "comfyui";
    friendlyValidation.className = "workflow-editor-friendly-status";
    if (result.valid !== true) {
      friendlyValidation.classList.add("error");
      friendlyValidation.append(create("strong", "", "工作流校验未通过"));
      const errors = Array.isArray(result.errors) && result.errors.length > 0
        ? result.errors
        : [result.error ?? "未知错误"];
      const list = create("ul");
      for (const item of errors) {
        list.append(create("li", "", item));
      }
      friendlyValidation.append(list);
      return;
    }
    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (warnings.length === 0) {
      friendlyValidation.classList.add("valid");
      friendlyValidation.append(create("strong", "", "校验通过，没有发现问题。"));
      return;
    }
    friendlyValidation.classList.add("warn");
    friendlyValidation.append(create("strong", "", `校验通过，但有以下提示（${warnings.length}）：`));
    const list = create("ul");
    for (const item of warnings) {
      list.append(create("li", "", item));
    }
    friendlyValidation.append(list);
  }

  // ---- 模型文件建议（可失败，失败时仍可手写） ----

  function refreshModelDatalists() {
    for (const entry of datalistEntries) {
      if (entry.type === "model") {
        fillDatalist(entry.list, modelSuggestions[entry.key] ?? []);
      }
    }
  }

  function requestModelSuggestions() {
    if (suggestionsRequested || fields === null || fields.channel.value !== "comfyui") {
      return;
    }
    suggestionsRequested = true;
    const categories = [...new Set(MODEL_BINDINGS.flatMap((binding) => binding.aliases ?? [binding.category]))];
    const requests = categories.map(async (category) => {
      try {
        const query = new URLSearchParams({
          root: "comfyui",
          category,
          limit: "100",
          usage: "0",
        });
        const payload = await getJson(`/api/models/files?${query.toString()}`);
        const values = [];
        for (const item of payload?.items ?? []) {
          const path = typeof item?.path === "string" ? item.path : "";
          const value = normalizeModelOptionPath(path, item?.category ?? category);
          if (value !== "") {
            values.push(value);
          }
        }
        return [category, values];
      } catch {
        return [category, []];
      }
    });
    Promise.all(requests).then((entries) => {
      if (closed) {
        return;
      }
      const byCategory = new Map(entries);
      for (const binding of MODEL_BINDINGS) {
        const set = new Set();
        for (const alias of binding.aliases ?? [binding.category]) {
          for (const value of byCategory.get(alias) ?? []) {
            set.add(value);
          }
        }
        modelSuggestions[binding.key] = [...set].slice(0, 200);
      }
      refreshModelDatalists();
    }).catch(() => {
      // 搜索失败时保留文本输入，用户可以继续手写 ComfyUI 模型文件名。
    });
  }

  // ---- 起步模板 ----

  function applyScaffold(scaffold, { preserveWorkflowValues = false, preserveClipType = true } = {}) {
    if (scaffold === null) {
      return;
    }
    const previousWorkflow = currentWorkflow;
    const previousMeta = currentMeta;
    const previousDefaults = lastScaffoldDefaults;
    const nextWorkflow = cloneValue(isPlainObject(scaffold.workflow) ? scaffold.workflow : {});
    const nextMeta = cloneValue(isPlainObject(scaffold.meta) ? scaffold.meta : {});
    if (
      preserveWorkflowValues
      && isPlainObject(previousWorkflow)
      && Object.keys(previousWorkflow).length > 0
    ) {
      applyPreservedValues(previousWorkflow, previousMeta, nextWorkflow, nextMeta, { preserveClipType });
    }
    currentWorkflow = nextWorkflow;
    currentMeta = nextMeta;
    selectedScaffoldId = scaffold.id;

    const info = scaffold.metadata ?? {};
    const nextDefaults = {
      title: String(info.title ?? scaffold.title ?? ""),
      description: String(info.description ?? scaffold.description ?? ""),
      family: String(info.family ?? scaffold.family ?? ""),
      tags: tagsToText(info.tags ?? scaffold.tags ?? []),
    };
    for (const key of ["title", "description", "family", "tags"]) {
      if (preserveWorkflowValues && previousDefaults !== null) {
        if (fields[key].value === previousDefaults[key]) {
          fields[key].value = nextDefaults[key];
        }
      } else {
        fields[key].value = nextDefaults[key];
      }
    }
    lastScaffoldDefaults = nextDefaults;
    if (!preserveWorkflowValues) {
      const infoChannel = typeof info.channel === "string" ? info.channel : scaffold.channel ?? "comfyui";
      fields.channel.value = channels.some((item) => item.value === infoChannel) ? infoChannel : "comfyui";
    }
    setModeCheckboxes([generationMode]);
    syncModeFieldVisibility();
    syncJsonFromState({ hideResultPanel: true });
  }

  function confirmReplaceCustomWorkflow() {
    if (selectedScaffoldId !== "" || Object.keys(currentWorkflow).length === 0) {
      return true;
    }
    return window.confirm("切换模型类型或生成模式会按起步模板替换当前自定义工作流的节点，已填写的模型文件、常用参数与提示词会尽量保留。继续吗？");
  }

  function selectScaffoldForSelection({ preserveClipType = true } = {}) {
    const scaffoldId = scaffoldIdFor(modelType, generationMode);
    const scaffold = scaffolds.find((item) => item.id === scaffoldId) ?? null;
    if (scaffold === null) {
      setError(`没有找到当前模型类型与生成模式对应的起步模板（${scaffoldId || "未知"}）；请在「高级」中粘贴 API JSON。`);
      renderContent();
      return false;
    }
    applyScaffold(scaffold, { preserveWorkflowValues: true, preserveClipType });
    hideMessage();
    renderContent();
    updateDirty();
    if (!jsonDirty) {
      void validateState({ quiet: true });
    }
    return true;
  }

  function changeModelType(next) {
    if (next === modelType) {
      return;
    }
    if (!confirmReplaceCustomWorkflow()) {
      renderContent();
      return;
    }
    const previous = modelType;
    modelType = next;
    if (!selectScaffoldForSelection({ preserveClipType: false })) {
      modelType = previous;
    }
  }

  function changeGenerationMode(next) {
    if (next === generationMode) {
      return;
    }
    if (!confirmReplaceCustomWorkflow()) {
      renderContent();
      return;
    }
    const previous = generationMode;
    generationMode = next;
    setModeCheckboxes([generationMode]);
    if (!selectScaffoldForSelection()) {
      generationMode = previous;
    }
  }

  // ---- 友好表单渲染 ----

  function buildChannelNote(channelValue) {
    const channel = channels.find((item) => item.value === channelValue);
    const note = create("div", "workflow-editor-group workflow-editor-channel-note");
    note.append(create(
      "p",
      "hint",
      `当前通道「${channel?.label ?? channelValue}」通过模型配置管理运行方式，不需要在这里填写 ComfyUI 模型文件、采样器或提示词。`,
    ));
    note.append(create(
      "p",
      "hint",
      hasExistingWorkflow
        ? "你仍可以修改基础信息，并在底部「高级」中查看或编辑现有工作流 JSON。"
        : "这里只需维护基础信息；工作流内容由对应通道的模型配置决定。",
    ));
    return note;
  }

  function buildScaffoldSelectors() {
    const group = create("div", "workflow-editor-group workflow-editor-scaffold-selectors");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "模板与模式"));
    group.append(head);
    const grid = create("div", "workflow-editor-field-grid");

    const typeSelect = create("select");
    typeSelect.name = "modelType";
    typeSelect.setAttribute("aria-label", "模型类型与结构");
    for (const item of MODEL_TYPES) {
      const option = create("option", "", item.label);
      option.value = item.value;
      typeSelect.append(option);
    }
    typeSelect.value = modelType;
    typeSelect.addEventListener("change", () => {
      changeModelType(typeSelect.value);
    });
    grid.append(buildField("模型类型 / 结构", typeSelect, "切换结构时会尽量保留已填写的模型文件、参数与提示词。"));

    const modeSelect = create("select");
    modeSelect.name = "generationMode";
    modeSelect.setAttribute("aria-label", "生成模式");
    for (const item of GENERATION_MODES) {
      const label = modes.find((mode) => mode.value === item.value)?.label ?? item.label;
      const option = create("option", "", label);
      option.value = item.value;
      modeSelect.append(option);
    }
    modeSelect.value = generationMode;
    modeSelect.addEventListener("change", () => {
      changeGenerationMode(modeSelect.value);
    });
    grid.append(buildField("生成模式", modeSelect, "生成模式会决定需要的参考图、蒙版以及默认参数；支持的模式会自动同步。"));
    group.append(grid);

    const scaffold = scaffolds.find((item) => item.id === selectedScaffoldId)
      ?? scaffolds.find((item) => item.id === scaffoldIdFor(modelType, generationMode))
      ?? null;
    group.append(create(
      "p",
      "hint workflow-editor-scaffold-note",
      scaffold === null
        ? "当前组合没有内置起步模板，请在底部「高级」中粘贴 ComfyUI API JSON。"
        : `${scaffold.title}：${scaffold.description}`,
    ));
    return group;
  }

  function buildModelGroup() {
    const entries = MODEL_BINDINGS
      .map((binding) => ({
        binding,
        target: resolveModelTarget(currentWorkflow, currentMeta, binding.key),
      }))
      .filter((entry) => entry.target !== null);
    if (entries.length === 0) {
      return null;
    }
    const group = create("div", "workflow-editor-group");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "模型文件"));
    group.append(head);
    group.append(create(
      "p",
      "hint",
      "在自定义模型里绑定模型文件后，会按模型配置自动替换这里的默认值。可直接输入，或从 ComfyUI 模型目录中选择。",
    ));

    const grid = create("div", "workflow-editor-field-grid");
    for (const { binding, target } of entries) {
      const input = create("input");
      input.type = "text";
      input.name = `model-${binding.key}`;
      input.autocomplete = "off";
      input.placeholder = "选择或输入 ComfyUI 中的模型文件名";
      input.value = target.value === undefined || target.value === null ? "" : String(target.value);
      const listId = `workflowEditorModelList-${binding.key}-${++datalistSeq}`;
      input.setAttribute("list", listId);
      const list = create("datalist");
      list.id = listId;
      datalistEntries.push({ list, key: binding.key, type: "model" });
      fillDatalist(list, modelSuggestions[binding.key] ?? []);
      input.addEventListener("input", () => {
        writeModelValue(currentWorkflow, currentMeta, binding.key, input.value);
        onFriendlyEdit();
      });
      const hint = binding.key === "clip2" ? "FLUX.1 等双文本编码器工作流使用" : "";
      const field = buildField(binding.label, input, hint);
      field.append(list);
      grid.append(field);
    }
    group.append(grid);
    return group;
  }

  function buildParamsGroup() {
    const group = create("div", "workflow-editor-group");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "默认生成参数"));
    group.append(head);
    group.append(create("p", "hint", "在创作页单独设置这些参数时会覆盖这里的默认值。"));

    const metaInputs = isPlainObject(currentMeta.inputs) ? currentMeta.inputs : {};
    const knownKeys = new Set(PARAM_FIELDS.map((field) => field.key));
    knownKeys.add("sampler");
    knownKeys.add("scheduler");
    const unknownKeys = Object.keys(metaInputs).filter((key) => !knownKeys.has(key));
    const entries = PARAM_FIELDS
      .map((def) => ({ def, targets: resolveParamTargets(currentWorkflow, currentMeta, def.key) }))
      .filter((entry) => entry.targets.length > 0);

    if (entries.length === 0) {
      group.append(create("p", "hint", "当前工作流没有可编辑的默认生成参数。"));
    } else {
      const grid = create("div", "workflow-editor-field-grid");
      for (const { def, targets } of entries) {
        const found = targets.find((target) => target.hasValue);
        const currentValue = found === undefined ? undefined : found.value;
        const input = create("input");
        input.name = `param-${def.key}`;
        input.autocomplete = "off";
        if (def.kind === "number") {
          input.type = "number";
          input.inputMode = "decimal";
          input.step = def.step ?? "any";
          input.value = currentValue === undefined || currentValue === null ? "" : String(currentValue);
          input.addEventListener("input", () => {
            const trimmed = input.value.trim();
            if (trimmed === "") {
              return;
            }
            const numeric = Number(trimmed);
            if (!Number.isFinite(numeric)) {
              return;
            }
            writeParamValue(currentWorkflow, currentMeta, def.key, numeric);
            onFriendlyEdit();
          });
          input.addEventListener("blur", () => {
            const value = readParamValue(currentWorkflow, currentMeta, def.key);
            if (value !== undefined && value !== null) {
              input.value = String(value);
            }
          });
        } else {
          input.type = "text";
          input.value = currentValue === undefined || currentValue === null ? "" : String(currentValue);
          input.addEventListener("input", () => {
            writeParamValue(currentWorkflow, currentMeta, def.key, input.value);
            onFriendlyEdit();
          });
        }
        const field = buildField(def.label, input);
        if (def.key === "clipType") {
          const listId = `workflowEditorClipTypes-${++datalistSeq}`;
          input.setAttribute("list", listId);
          input.placeholder = "stable_diffusion / sd3 / flux / flux2";
          const list = create("datalist");
          list.id = listId;
          fillDatalist(list, CLIP_TYPE_SUGGESTIONS);
          field.append(list);
        }
        grid.append(field);
      }
      group.append(grid);
    }
    if (unknownKeys.length > 0) {
      group.append(create(
        "p",
        "hint",
        `另有自定义变量：${unknownKeys.join("、")}；可在底部「高级」中编辑。`,
      ));
    }
    return group;
  }

  function buildSamplerGroup() {
    const samplerInfo = detectSampler(currentWorkflow);
    const entries = [];
    if (samplerInfo.sampler !== null) {
      entries.push({ key: "sampler", label: "采样器", target: samplerInfo.sampler, suggestions: SAMPLER_SUGGESTIONS });
    }
    if (samplerInfo.scheduler !== null) {
      entries.push({ key: "scheduler", label: "调度器", target: samplerInfo.scheduler, suggestions: SCHEDULER_SUGGESTIONS });
    }
    if (entries.length === 0) {
      return null;
    }
    const group = create("div", "workflow-editor-group");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "采样器 / 调度器"));
    group.append(head);
    group.append(create("p", "hint", "选择常用的采样算法与调度方式；未列出的当前值会保留。"));
    const grid = create("div", "workflow-editor-field-grid");
    for (const entry of entries) {
      const select = create("select");
      select.name = entry.key;
      select.setAttribute("aria-label", entry.label);
      const current = entry.target.value ?? "";
      for (const suggestion of entry.suggestions) {
        const option = create("option", "", suggestion);
        option.value = suggestion;
        select.append(option);
      }
      if (!entry.suggestions.includes(current)) {
        const option = create("option", "", current === "" ? "（未设置）" : `${current}（当前）`);
        option.value = current;
        select.append(option);
      }
      select.value = current;
      select.addEventListener("change", () => {
        writeNodeInput(currentWorkflow, entry.target, select.value);
        onFriendlyEdit();
      });
      grid.append(buildField(entry.label, select));
    }
    group.append(grid);
    return group;
  }

  function buildPromptsGroup() {
    const entries = [
      { role: "positive", label: "默认正向提示词", target: detectPromptNode(currentWorkflow, currentMeta.positive) },
      { role: "negative", label: "默认负向提示词", target: detectPromptNode(currentWorkflow, currentMeta.negative) },
    ].filter((entry) => entry.target !== null);
    if (entries.length === 0) {
      return null;
    }
    const group = create("div", "workflow-editor-group");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "默认提示词"));
    group.append(head);
    group.append(create("p", "hint", "在创作页填写的提示词会覆盖这里的默认值；这里设置的是默认提示词。"));
    const grid = create("div", "workflow-editor-prompts");
    for (const entry of entries) {
      const textarea = create("textarea");
      textarea.name = `prompt-${entry.role}`;
      textarea.rows = 3;
      textarea.spellcheck = false;
      textarea.value = entry.target.text;
      textarea.placeholder = entry.role === "positive"
        ? "例如：一只坐在窗台上的猫，柔和日光，写实摄影"
        : "可选：不希望出现的内容";
      textarea.setAttribute("aria-label", entry.label);
      textarea.addEventListener("input", () => {
        currentWorkflow[entry.target.nodeId].inputs.text = textarea.value;
        onFriendlyEdit();
      });
      const field = buildField(entry.label, textarea);
      if (entries.length === 1) {
        field.classList.add("workflow-editor-field-wide");
      }
      grid.append(field);
    }
    group.append(grid);
    return group;
  }

  function buildOverviewGroup() {
    const group = create("div", "workflow-editor-group workflow-editor-overview");
    const head = create("div", "workflow-editor-group-head");
    head.append(create("h5", "", "流程概览"));
    group.append(head);

    const stages = describeStages(currentWorkflow);
    if (stages.length > 0) {
      const flow = create("div", "workflow-editor-stages");
      flow.setAttribute("aria-label", "流程阶段");
      stages.forEach((stage, index) => {
        if (index > 0) {
          flow.append(create("span", "workflow-editor-stage-arrow", "→"));
        }
        const chip = create("span", "workflow-editor-stage-chip", stage.label);
        chip.title = `${stage.count} 个节点`;
        flow.append(chip);
      });
      group.append(flow);
    } else {
      group.append(create("p", "hint", "未识别到常见的流程节点，可在底部「高级」查看或编辑 JSON。"));
    }

    const nodeCount = isPlainObject(currentWorkflow) ? Object.keys(currentWorkflow).length : 0;
    const facts = create("div", "workflow-editor-overview-facts");
    facts.append(create("span", "", `共 ${nodeCount} 个节点`));
    const bindingLabels = summarizeBindings(currentMeta);
    facts.append(create(
      "span",
      "",
      bindingLabels.length > 0 ? `识别到：${bindingLabels.join(" · ")}` : "尚未识别到关键绑定",
    ));
    group.append(facts);

    const modelBindings = MODEL_BINDINGS.filter((binding) => resolveModelTarget(currentWorkflow, currentMeta, binding.key) !== null);
    const samplerInfo = detectSampler(currentWorkflow);
    const missing = [];
    if (modelBindings.length === 0) {
      missing.push("模型加载绑定");
    }
    if (detectPromptNode(currentWorkflow, currentMeta.positive) === null) {
      missing.push("正向提示词节点");
    }
    if (samplerInfo.sampler === null && samplerInfo.scheduler === null) {
      missing.push("采样节点");
    }
    if (missing.length > 0) {
      group.append(create(
        "p",
        "hint workflow-editor-overview-note",
        `未检测到${missing.join("、")}；已尽可能展示可识别的字段，可展开底部「高级」编辑 JSON 或使用「自动推导绑定」。`,
      ));
    }
    return group;
  }

  function renderContent() {
    if (contentHost === null) {
      return;
    }
    contentHost.replaceChildren();
    datalistEntries = [];
    const channelValue = fields.channel.value;
    const isComfy = channelValue === "comfyui";
    if (advancedDetails !== null) {
      advancedDetails.hidden = !(isComfy || hasExistingWorkflow);
    }
    if (friendlyValidation !== null) {
      friendlyValidation.hidden = !isComfy || friendlyValidationResult === null;
    }
    if (!isComfy) {
      if (contentSubHint !== null) {
        contentSubHint.textContent = "由通道模型配置管理";
      }
      contentHost.append(buildChannelNote(channelValue));
      return;
    }
    if (contentSubHint !== null) {
      if (isNewFromScaffold) {
        const currentScaffold = scaffolds.find((item) => item.id === selectedScaffoldId);
        contentSubHint.textContent = currentScaffold !== undefined
          ? `当前模板：${currentScaffold.title}`
          : "自定义 JSON";
      } else {
        contentSubHint.textContent = hasExistingWorkflow ? "根据当前工作流自动识别常用字段" : "尚未提供工作流";
      }
    }
    void requestModelSuggestions();
    if (isNewFromScaffold) {
      contentHost.append(buildScaffoldSelectors());
    }
    if (!isPlainObject(currentWorkflow) || Object.keys(currentWorkflow).length === 0) {
      const empty = create("div", "workflow-editor-group workflow-editor-empty");
      empty.append(create(
        "p",
        "hint",
        "还没有工作流内容。请展开底部「高级」，粘贴 ComfyUI API 格式 JSON 后点击「应用 JSON 到表单」。",
      ));
      contentHost.append(empty);
      return;
    }
    const groups = [
      buildModelGroup(),
      buildParamsGroup(),
      buildSamplerGroup(),
      buildPromptsGroup(),
      buildOverviewGroup(),
    ];
    for (const group of groups) {
      if (group !== null) {
        contentHost.append(group);
      }
    }
  }

  // ---- 校验与高级 JSON ----

  async function validateState({ quiet = false } = {}) {
    if (!isPlainObject(currentWorkflow) || Object.keys(currentWorkflow).length === 0) {
      if (!quiet) {
        const message = "工作流没有节点内容";
        showPanelError(resultPanel, message);
        setStatus(message);
      }
      return null;
    }
    if (!quiet) {
      setStatus("正在校验工作流…");
    }
    try {
      const result = await postJson("/api/workflows/validate", {
        workflow: currentWorkflow,
        meta: currentMeta,
        metadata: collectMetadata(),
      });
      if (closed) {
        return result;
      }
      renderValidationPanel(resultPanel, result);
      updateFriendlyValidation(result);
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

  function scheduleValidation() {
    clearTimeout(validationTimer);
    validationTimer = setTimeout(() => {
      validationTimer = null;
      if (closed || saving || jsonDirty || fields.channel.value !== "comfyui") {
        return;
      }
      if (!isPlainObject(currentWorkflow) || Object.keys(currentWorkflow).length === 0) {
        return;
      }
      void validateState({ quiet: true });
    }, 300);
  }

  async function validateParsedDocument(parsed, { forceDerive = false } = {}) {
    const baseMetadata = collectMetadata();
    const safeMetadata = { ...baseMetadata, title: baseMetadata.title || "草稿" };
    if (!forceDerive && parsed.wrapped && isPlainObject(parsed.meta)) {
      const result = await postJson("/api/workflows/validate", {
        workflow: parsed.workflow,
        meta: parsed.meta,
        metadata: { ...safeMetadata, modes: modesFromMeta(parsed.meta) },
      });
      return {
        result,
        nextMeta: isPlainObject(result.meta) ? result.meta : parsed.meta,
      };
    }
    const first = await postJson("/api/workflows/validate", {
      workflow: parsed.workflow,
      meta: null,
      deriveMeta: true,
    });
    if (first.valid !== true) {
      return { result: first, nextMeta: null };
    }
    const nextMeta = isPlainObject(first.meta) ? first.meta : {};
    let finalResult = first;
    try {
      const second = await postJson("/api/workflows/validate", {
        workflow: parsed.workflow,
        meta: nextMeta,
        metadata: { ...safeMetadata, modes: modesFromMeta(nextMeta) },
      });
      finalResult = second;
    } catch {
      // 第二次只用于带元数据的提示；失败时保留已通过的推导结果。
    }
    return { result: finalResult, nextMeta };
  }

  function failJsonResult(result) {
    const errors = Array.isArray(result.errors) && result.errors.length > 0
      ? result.errors
      : [result.error ?? "未知错误"];
    renderValidationPanel(resultPanel, result);
    showMessage(`工作流 JSON 校验失败：${errors.join("；")}`, "error");
    if (advancedDetails !== null) {
      advancedDetails.open = true;
      if (typeof advancedDetails.scrollIntoView === "function") {
        advancedDetails.scrollIntoView({ block: "nearest" });
      }
    }
    setStatus(`校验失败：${errors[0]}`);
  }

  function failJsonMessage(message) {
    showPanelError(resultPanel, message);
    showMessage(message, "error");
    if (advancedDetails !== null) {
      advancedDetails.open = true;
      if (typeof advancedDetails.scrollIntoView === "function") {
        advancedDetails.scrollIntoView({ block: "nearest" });
      }
    }
    setStatus(message);
  }

  function applyDocumentToForm({ workflow, meta, result, status }) {
    currentWorkflow = workflow;
    currentMeta = meta;
    selectedScaffoldId = "";
    lastScaffoldDefaults = null;
    const nextModes = modesFromMeta(result.meta);
    generationMode = nextModes[0] ?? generationMode;
    setModeCheckboxes(nextModes.length > 0 ? nextModes : [generationMode]);
    const inferred = inferModelType(currentWorkflow, currentMeta);
    if (inferred !== null && isNewFromScaffold) {
      modelType = inferred;
    }
    jsonDirty = false;
    jsonTextarea.value = formatDocument(currentMeta, currentWorkflow);
    hideMessage();
    renderContent();
    renderValidationPanel(resultPanel, result);
    updateFriendlyValidation(result);
    updateDirty();
    setStatus(status);
  }

  async function runDraftValidate() {
    let parsed;
    try {
      parsed = parseJsonText(jsonTextarea.value);
    } catch (error) {
      showPanelError(resultPanel, error.message);
      setStatus(error.message);
      return null;
    }
    setStatus("正在校验工作流 JSON…");
    let outcome;
    try {
      outcome = await validateParsedDocument(parsed);
    } catch (error) {
      if (closed) {
        return null;
      }
      showPanelError(resultPanel, `校验请求失败：${error.message}`);
      setStatus(`校验请求失败：${error.message}`);
      return null;
    }
    if (closed) {
      return null;
    }
    const result = outcome.result;
    renderValidationPanel(resultPanel, result);
    setStatus(
      result.valid === true
        ? result.metaDerived === true
          ? "校验通过（已自动推导绑定）"
          : "校验通过"
        : `校验失败：${result.error ?? "请查看错误信息"}`,
    );
    return result;
  }

  async function applyJsonFromTextarea() {
    let parsed;
    try {
      parsed = parseJsonText(jsonTextarea.value);
    } catch (error) {
      failJsonMessage(error.message);
      return false;
    }
    setStatus("正在校验并应用 JSON…");
    let outcome;
    try {
      outcome = await validateParsedDocument(parsed);
    } catch (error) {
      if (closed) {
        return false;
      }
      failJsonResult({
        valid: false,
        error: `校验请求失败：${error.message}`,
        errors: [`校验请求失败：${error.message}`],
        warnings: [],
        analysis: null,
        metaDerived: false,
      });
      return false;
    }
    if (closed) {
      return false;
    }
    const result = outcome.result;
    if (result.valid !== true) {
      failJsonResult(result);
      return false;
    }
    const nextWorkflow = cloneValue(parsed.workflow);
    const nextMeta = cloneValue(
      isPlainObject(result.meta)
        ? result.meta
        : isPlainObject(outcome.nextMeta)
          ? outcome.nextMeta
          : {},
    );
    applyDocumentToForm({
      workflow: nextWorkflow,
      meta: nextMeta,
      result,
      status: result.metaDerived === true ? "已应用 JSON 并自动推导绑定" : "已应用 JSON 到表单",
    });
    return true;
  }

  async function deriveBindingsFromTextarea() {
    let parsed;
    try {
      parsed = parseJsonText(jsonTextarea.value);
    } catch (error) {
      failJsonMessage(error.message);
      return false;
    }
    setStatus("正在自动推导绑定…");
    let outcome;
    try {
      outcome = await validateParsedDocument(parsed, { forceDerive: true });
    } catch (error) {
      if (closed) {
        return false;
      }
      failJsonResult({
        valid: false,
        error: `校验请求失败：${error.message}`,
        errors: [`校验请求失败：${error.message}`],
        warnings: [],
        analysis: null,
        metaDerived: false,
      });
      return false;
    }
    if (closed) {
      return false;
    }
    const result = outcome.result;
    if (result.valid !== true) {
      failJsonResult(result);
      return false;
    }
    const nextMeta = cloneValue(
      isPlainObject(result.meta)
        ? result.meta
        : isPlainObject(outcome.nextMeta)
          ? outcome.nextMeta
          : {},
    );
    applyDocumentToForm({
      workflow: cloneValue(parsed.workflow),
      meta: nextMeta,
      result,
      status: "已自动推导绑定并应用到表单",
    });
    return true;
  }

  // ---- 保存与关闭 ----

  function close(result) {
    if (closed) {
      return;
    }
    closed = true;
    clearTimeout(validationTimer);
    validationTimer = null;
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

  async function handleSubmit(event) {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (!isAdmin) {
      setError("工作流属于当前机器，只有管理员可以创建或修改。");
      return;
    }
    let metadata = collectMetadata();
    if (metadata.title === "") {
      setError("请填写工作流标题");
      fields.title.focus();
      return;
    }
    if (metadata.modes.length === 0) {
      setError("请至少选择一种支持的生成模式");
      return;
    }

    saving = true;
    saveButton.disabled = true;
    try {
      if (jsonDirty) {
        setStatus("正在应用高级 JSON…");
        const applied = await applyJsonFromTextarea();
        if (!applied) {
          return;
        }
        metadata = collectMetadata();
        if (metadata.title === "") {
          setError("请填写工作流标题");
          fields.title.focus();
          return;
        }
        if (metadata.modes.length === 0) {
          setError("请至少选择一种支持的生成模式");
          return;
        }
      }

      const payload = { metadata };
      const changed = documentChanged();
      if (effectiveMode === "edit") {
        payload.name = editName;
        if (changed) {
          payload.workflow = currentWorkflow;
          payload.meta = currentMeta;
        }
      } else if (copyFrom !== null && !changed) {
        payload.copyFrom = copyFrom;
      } else {
        payload.workflow = currentWorkflow;
        payload.meta = currentMeta;
      }

      setStatus("正在保存工作流…");
      const saved = effectiveMode === "edit"
        ? await postJson("/api/workflows/update", payload)
        : await postJson("/api/workflows/create", payload);
      saving = false;
      saveButton.disabled = false;
      setStatus("工作流已保存");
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
      if (!closed) {
        setError(error.message);
      }
    } finally {
      if (!closed) {
        saving = false;
        saveButton.disabled = false;
      }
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
  const heading = create(
    "h3",
    "",
    effectiveMode === "edit"
      ? "编辑工作流"
      : copyFrom !== null
        ? "复制并编辑工作流"
        : "新建工作流",
  );
  heading.id = "workflowEditorTitle";
  const hint = create(
    "p",
    "hint",
    effectiveMode === "edit"
      ? `直接修改常用参数、模型文件与提示词，无需编辑 JSON；保存后引用它的自定义模型会继续使用当前文件名。${detail?.name ? `当前文件：${detail.name}` : ""}`
      : copyFrom !== null
        ? `内置工作流保持只读；保存后会创建为我的工作流副本（来源：${detail?.name ?? copyFrom}）。可直接调整参数与模型文件。`
        : "选择模型结构与生成模式，填写模型文件和常用参数即可创建；高级选项里仍可粘贴 ComfyUI API 格式 JSON。",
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

  // 错误/保存结果提示（始终位于顶部，不依赖高级区域展开）
  messagePanel = create("div", "workflow-editor-result workflow-editor-message");
  messagePanel.hidden = true;
  messagePanel.setAttribute("role", "alert");
  body.append(messagePanel);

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

  modeField = create("fieldset", "workflow-editor-modes workflow-editor-field-wide");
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

  // 工作流内容（简易设置）
  contentSection = create("section", "workflow-editor-section workflow-editor-content-section");
  const contentHead = create("div", "workflow-editor-section-head");
  contentHead.append(
    create("h4", "", "工作流内容"),
    create("span", "hint workflow-editor-content-hint", ""),
  );
  contentSubHint = contentHead.lastElementChild;
  contentHost = create("div", "workflow-editor-content");
  friendlyValidation = create("div", "workflow-editor-friendly-status");
  friendlyValidation.hidden = true;
  contentSection.append(contentHead, contentHost, friendlyValidation);
  body.append(contentSection);

  // 高级 JSON（默认折叠）
  advancedDetails = create("details", "workflow-editor-advanced");
  const advancedSummary = create("summary", "", "高级：查看或粘贴 ComfyUI API JSON");
  const advancedBody = create("div", "workflow-editor-advanced-body");
  advancedBody.append(create(
    "p",
    "hint",
    "日常使用不需要打开这里。仅在导入已有工作流、手动调整节点或排查绑定时使用；修改后请点击「应用 JSON 到表单」或直接保存。",
  ));
  const jsonActions = create("div", "workflow-editor-json-actions");
  const validateButton = makeButton("校验并分析", "ghost small", () => {
    void runDraftValidate();
  });
  const deriveButton = makeButton("自动推导绑定", "ghost small", () => {
    void deriveBindingsFromTextarea();
  });
  deriveButton.title = "根据采样器、提示词与加载器节点重新生成 meta 绑定";
  const applyJsonButton = makeButton("应用 JSON 到表单", "primary small", () => {
    void applyJsonFromTextarea();
  });
  const jsonActionsHint = create("span", "hint", "修改或粘贴 JSON 后，点击「应用 JSON 到表单」或直接保存。");
  jsonActions.append(validateButton, deriveButton, applyJsonButton, jsonActionsHint);
  jsonTextarea = create("textarea", "workflow-editor-json");
  jsonTextarea.name = "workflowJson";
  jsonTextarea.rows = 14;
  jsonTextarea.spellcheck = false;
  jsonTextarea.setAttribute("aria-label", "ComfyUI API 格式工作流 JSON");
  jsonTextarea.placeholder = "{\n  \"meta\": { \"checkpoint\": [\"1\", \"ckpt_name\"], \"positive\": \"2\" },\n  \"workflow\": {\n    \"1\": { \"class_type\": \"CheckpointLoaderSimple\", \"inputs\": { \"ckpt_name\": \"model.safetensors\" } }\n  }\n}";
  resultPanel = create("div", "workflow-editor-result");
  resultPanel.hidden = true;
  resultPanel.setAttribute("role", "status");
  resultPanel.setAttribute("aria-live", "polite");
  advancedBody.append(jsonActions, jsonTextarea, resultPanel);
  advancedDetails.append(advancedSummary, advancedBody);
  body.append(advancedDetails);

  form.append(body);

  const foot = create("div", "modal-foot");
  statusText = create(
    "span",
    "hint workflow-editor-status",
    effectiveMode === "edit"
      ? `正在编辑：${detail?.metadata?.title ?? editName}`
      : copyFrom !== null
        ? `复制并编辑：${detail?.name ?? copyFrom}`
        : "新建工作流",
  );
  statusText.setAttribute("role", "status");
  statusText.setAttribute("aria-live", "polite");
  dirtyHint = create("span", "workflow-editor-dirty", "有未保存的更改");
  dirtyHint.hidden = true;
  const footActions = create("div", "modal-foot-actions");
  const cancelButton = makeButton("取消", "ghost small", () => tryClose());
  saveButton = create("button", "primary small", effectiveMode === "edit" ? "保存修改" : "创建工作流");
  saveButton.type = "submit";
  saveButton.disabled = !isAdmin;
  footActions.append(cancelButton, saveButton);
  foot.append(statusText, dirtyHint, footActions);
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

  // ---- 初始化字段与工作流状态 ----

  if (detail !== null && (effectiveMode === "edit" || copyFrom !== null)) {
    const info = detail.metadata ?? {};
    const baseTitle = info.title || String(detail.name ?? copyFrom ?? "").replace(/\.json$/i, "");
    fields.title.value = copyFrom !== null && effectiveMode === "create" ? `${baseTitle} 副本` : baseTitle;
    fields.description.value = info.description ?? "";
    fields.family.value = info.family ?? "";
    fields.tags.value = tagsToText(info.tags ?? []);
    fields.channel.value = channels.some((item) => item.value === info.channel) ? info.channel : "comfyui";
    const detailModes = Array.isArray(info.modes) && info.modes.length > 0
      ? info.modes
      : modesFromMeta(isPlainObject(detail.meta) ? detail.meta : {});
    setModeCheckboxes(detailModes);
    generationMode = detailModes[0] ?? "generations";
    currentWorkflow = cloneValue(isPlainObject(detail.workflow) ? detail.workflow : {});
    currentMeta = cloneValue(isPlainObject(detail.meta) ? detail.meta : {});
    initialWorkflow = cloneValue(currentWorkflow);
    initialMeta = cloneValue(currentMeta);
  } else {
    const preferred = typeof options.scaffoldId === "string" ? options.scaffoldId : "";
    let scaffold = scaffolds.find((item) => item.id === preferred) ?? null;
    let spec = scaffoldSpecFromId(preferred);
    if (scaffold === null) {
      scaffold = scaffolds.find((item) => item.id === "checkpoint-text-to-image") ?? scaffolds[0] ?? null;
      spec = scaffold !== null ? scaffoldSpecFromId(scaffold.id) : null;
    }
    if (spec === null && scaffold !== null) {
      const inferredType = inferModelType(scaffold.workflow, scaffold.meta) ?? "checkpoint";
      const scaffoldModes = Array.isArray(scaffold.modes) && scaffold.modes.length > 0 ? scaffold.modes : ["generations"];
      spec = { modelType: inferredType, generationMode: scaffoldModes[0] ?? "generations" };
    }
    modelType = spec?.modelType ?? "checkpoint";
    generationMode = spec?.generationMode ?? "generations";
    fields.title.value = "";
    fields.description.value = "";
    fields.family.value = "";
    fields.tags.value = "";
    fields.channel.value = "comfyui";
    setModeCheckboxes([generationMode]);
    if (scaffold !== null) {
      applyScaffold(scaffold, { preserveWorkflowValues: false });
    } else {
      selectedScaffoldId = "";
      currentWorkflow = {};
      currentMeta = {};
    }
    initialWorkflow = cloneValue(currentWorkflow);
    initialMeta = cloneValue(currentMeta);
  }

  jsonTextarea.value = formatDocument(currentMeta, currentWorkflow);
  jsonDirty = false;
  syncModeFieldVisibility();
  renderContent();
  resetBaseline();
  updateDirty();

  // ---- 事件绑定 ----

  for (const input of [titleInput, familyInput, tagsInput, descriptionInput]) {
    input.addEventListener("input", () => {
      hideMessage();
      updateDirty();
    });
  }

  channelSelect.addEventListener("change", () => {
    if (isNewFromScaffold && fields.channel.value === "comfyui") {
      setModeCheckboxes([generationMode]);
    }
    syncModeFieldVisibility();
    hideMessage();
    renderContent();
    updateDirty();
    if (fields.channel.value === "comfyui" && isPlainObject(currentWorkflow) && Object.keys(currentWorkflow).length > 0 && !jsonDirty) {
      void validateState({ quiet: true });
    }
  });

  for (const control of modeControls.values()) {
    control.addEventListener("change", () => {
      if (isNewFromScaffold && fields.channel.value === "comfyui") {
        return;
      }
      hideMessage();
      updateDirty();
      scheduleValidation();
    });
  }

  jsonTextarea.addEventListener("input", () => {
    jsonDirty = true;
    hideMessage();
    hideResult();
    updateDirty();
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

  if (fields.channel.value === "comfyui" && isPlainObject(currentWorkflow) && Object.keys(currentWorkflow).length > 0) {
    void validateState({ quiet: true });
  }
  void requestModelSuggestions();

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
