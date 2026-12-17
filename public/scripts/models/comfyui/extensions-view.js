// ComfyUI 加速扩展卡片视图：状态徽标、目标模型选择、加速模型表单与卡片更新。
import { isAdmin } from "../../core/session.js";
import { create, makeButton } from "../../core/ui.js";

function lastLine(value) {
  const text = typeof value === "string" ? value : "";
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines.at(-1) ?? "";
}

function badgeFor(entry) {
  if (entry.kind === "attention") {
    if (entry.attention?.enabled === true) {
      return ["已启用", "ready"];
    }
    return entry.supported === true ? ["可启用", "pending"] : ["不支持", "missing"];
  }
  if (entry.installed === true) {
    return ["已安装", "ready"];
  }
  if (typeof entry.compatibilityIssue === "string" && entry.compatibilityIssue !== "") {
    return ["不兼容", "missing"];
  }
  if (entry.supported !== true || entry.blocked === true) {
    return ["不支持", "missing"];
  }
  return entry.installable === true ? ["可安装", "pending"] : ["不支持", "missing"];
}

function prerequisiteText(entry) {
  const parts = [];
  const prerequisite = entry.prerequisite;
  if (entry.blocked === true && prerequisite && prerequisite.available !== true) {
    parts.push(`缺少系统依赖：${prerequisite.label}`);
    if (typeof prerequisite.manual === "string" && prerequisite.manual !== "") {
      parts.push(prerequisite.manual);
    }
  } else if (typeof entry.manualInstruction === "string" && entry.manualInstruction !== "") {
    parts.push(entry.manualInstruction);
  }
  return parts.join(" ");
}

function selectField(labelText) {
  const label = create("label", "comfy-extension-field");
  const caption = create("span", "", labelText);
  const select = create("select");
  label.append(caption, select);
  return { label, select };
}

function checkboxField(labelText) {
  const label = create("label", "comfy-extension-check");
  const input = create("input");
  input.type = "checkbox";
  label.append(input, create("span", "", labelText));
  return { label, input };
}

function modelButtonText(entry, target) {
  if (entry.model?.action === "tensorrt") {
    return target?.engine ? "创建 TensorRT 加速模型" : "构建引擎并创建 TensorRT 模型";
  }
  if (entry.model?.action === "migraphx") {
    return "创建 MIGraphX 加速模型";
  }
  if (entry.model?.action === "rocm-ninodes") {
    return "创建 ROCm Ninodes 加速模型";
  }
  return "创建加速模型";
}

function createCard(entry, handlers) {
  const card = create("article", "comfy-extension");
  card.dataset.extensionId = entry.id;
  const head = create("div", "comfy-extension-head");
  const label = create("strong", "", "");
  const badge = create("span", "resource-badge", "");
  head.append(label, badge);
  const description = create("p", "hint comfy-extension-description", "");
  const note = create("p", "hint comfy-extension-note", "");
  const prerequisite = create("p", "hint danger-text comfy-extension-prerequisite", "");
  const status = create("p", "hint comfy-extension-status", "");
  const progress = create("pre", "comfy-extension-progress", "");
  const error = create("p", "hint danger-text comfy-extension-error", "");
  const actions = create("div", "comfy-extension-actions");
  progress.hidden = true;
  error.hidden = true;
  prerequisite.hidden = true;
  actions.hidden = true;

  const modelSection = create("div", "comfy-extension-model");
  const modelTitle = create("strong", "", "");
  const modelDetail = create("p", "hint comfy-extension-model-detail", "");
  const modelSupport = create("p", "hint comfy-extension-model-support", "");
  const modelControls = create("div", "comfy-extension-model-controls");
  const modelProgress = create("pre", "comfy-extension-progress", "");
  const modelError = create("p", "hint danger-text comfy-extension-error", "");
  const modelNote = create("p", "hint comfy-extension-model-note", "");
  modelProgress.hidden = true;
  modelError.hidden = true;
  modelNote.hidden = true;
  modelSection.append(modelTitle, modelDetail, modelSupport, modelControls, modelProgress, modelError, modelNote);
  modelControls.hidden = true;

  const nodes = {
    card,
    label,
    badge,
    description,
    note,
    prerequisite,
    status,
    progress,
    error,
    actions,
    installButton: null,
    attentionButton: null,
    modelSection,
    modelTitle,
    modelDetail,
    modelSupport,
    modelControls,
    modelProgress,
    modelError,
    modelNote,
    targetField: null,
    targetSelect: null,
    typeField: null,
    typeSelect: null,
    contextField: null,
    contextInput: null,
    modelButton: null,
    targets: Array.isArray(entry.model?.targets) ? entry.model.targets : [],
    targetSignature: "",
  };

  if (entry.kind === "plugin" && entry.installable === true) {
    const button = makeButton("", "primary tiny", () => {
      void handlers.install(entry.id);
    });
    button.hidden = true;
    actions.append(button);
    nodes.installButton = button;
  }
  if (entry.kind === "attention") {
    const button = makeButton("", "primary tiny", () => {
      void handlers.attention(entry.attention?.enabled !== true);
    });
    button.hidden = true;
    actions.append(button);
    nodes.attentionButton = button;
  }

  if (entry.model?.kind === "checkpoint") {
    const targetField = selectField("选择检查点模型");
    modelControls.append(targetField.label);
    nodes.targetField = targetField.label;
    nodes.targetSelect = targetField.select;
    nodes.targetSelect.addEventListener("change", () => {
      const target = nodes.targets.find((item) => item.checkpoint === nodes.targetSelect.value) ?? null;
      if (nodes.typeSelect !== null && target !== null) {
        const next = target.modelType || target.suggestedModelType || "";
        if ([...nodes.typeSelect.options].some((option) => option.value === next)) {
          nodes.typeSelect.value = next;
        }
      }
      handlers.refresh(entry.id);
    });
    const types = Array.isArray(entry.model.modelTypes) ? entry.model.modelTypes : [];
    if (types.length > 0) {
      const typeField = selectField("加速模型类型");
      for (const item of types) {
        const option = create("option");
        option.value = item.value;
        option.textContent = item.label;
        typeField.select.append(option);
      }
      modelControls.append(typeField.label);
      nodes.typeField = typeField.label;
      nodes.typeSelect = typeField.select;
    }
    if (entry.id === "migraphx") {
      const contextField = checkboxField("使用 T5 上下文（SD3.x）");
      modelControls.append(contextField.label);
      nodes.contextField = contextField.label;
      nodes.contextInput = contextField.input;
    }
    const button = makeButton("", "ghost tiny", () => {
      if (nodes.targetSelect === null) {
        return;
      }
      handlers.model(entry.id, {
        checkpoint: nodes.targetSelect.value,
        modelType: nodes.typeSelect?.value ?? "",
        context: nodes.contextInput?.checked === true,
      });
    });
    button.hidden = true;
    modelControls.append(button);
    nodes.modelButton = button;
  }

  card.append(head, description, note, prerequisite, status, progress, error, modelSection, actions);
  return nodes;
}

function populateTargets(entry, nodes) {
  if (nodes.targetSelect === null) {
    return;
  }
  const targets = Array.isArray(entry.model?.targets) ? entry.model.targets : [];
  const signature = JSON.stringify(targets.map((target) => [
    target.checkpoint,
    target.label,
    target.suggestedModelType,
    target.modelType,
    target.engine,
    target.accelerated,
    target.presetLabel,
  ]));
  if (signature === nodes.targetSignature) {
    nodes.targets = targets;
    return;
  }
  const previous = nodes.targetSelect.value;
  nodes.targetSelect.replaceChildren();
  if (targets.length === 0) {
    const option = create("option");
    option.value = "";
    option.textContent = "没有找到检查点模型";
    nodes.targetSelect.append(option);
  } else {
    for (const target of targets) {
      const option = create("option");
      option.value = target.checkpoint;
      const suffix = target.accelerated
        ? " · 已创建加速模型"
        : target.engine
          ? " · 已有引擎"
          : "";
      option.textContent = `${target.label}${suffix}`;
      nodes.targetSelect.append(option);
    }
    const keep = targets.some((target) => target.checkpoint === previous)
      ? previous
      : targets[0].checkpoint;
    nodes.targetSelect.value = keep;
  }
  nodes.targetSignature = signature;
  nodes.targets = targets;
  if (nodes.typeSelect !== null) {
    const selected = targets.find((target) => target.checkpoint === nodes.targetSelect.value) ?? targets[0] ?? null;
    const next = selected?.modelType || selected?.suggestedModelType || "";
    if ([...nodes.typeSelect.options].some((option) => option.value === next)) {
      nodes.typeSelect.value = next;
    }
  }
}

function renderModel(entry, nodes, { running, busy }) {
  const model = entry.model;
  if (model === null || typeof model !== "object") {
    nodes.modelSection.hidden = true;
    return;
  }
  nodes.modelSection.hidden = false;
  nodes.modelTitle.textContent = model.title ?? "模型支持";
  nodes.modelDetail.textContent = model.detail ?? "";
  nodes.modelDetail.hidden = nodes.modelDetail.textContent === "";
  const supported = Array.isArray(model.supportedModels) ? model.supportedModels : [];
  nodes.modelSupport.textContent = supported.length > 0 ? `支持模型：${supported.join("、")}` : "";
  nodes.modelSupport.hidden = nodes.modelSupport.textContent === "";
  populateTargets(entry, nodes);

  const task = model.task ?? {};
  if (task.running === true) {
    nodes.modelProgress.textContent = [task.phase, lastLine(task.detail)].filter(Boolean).join("\n");
    nodes.modelProgress.hidden = false;
  } else {
    nodes.modelProgress.hidden = true;
  }
  if (typeof task.error === "string" && task.error !== "") {
    nodes.modelError.textContent = `创建失败：${task.error}`;
    nodes.modelError.hidden = false;
  } else {
    nodes.modelError.hidden = true;
  }

  if (model.kind !== "checkpoint" || nodes.targetSelect === null || nodes.modelButton === null) {
    nodes.modelControls.hidden = true;
    if (model.kind === "catalog") {
      nodes.modelNote.textContent = model.count > 0
        ? `模型库已内置 ${model.count} 个模型${model.profileCount > 0 ? `，含 ${model.profileCount} 个自动接入配置` : ""}。`
        : "";
    } else if (model.kind === "attention") {
      nodes.modelNote.textContent = entry.attention?.enabled === true
        ? "当前已启用 ComfyUI CK（SageAttention）注意力。"
        : "";
    } else if (typeof task.detail === "string" && task.finishedAt > 0 && !task.running && task.error === null) {
      nodes.modelNote.textContent = task.detail;
    } else {
      nodes.modelNote.textContent = "";
    }
    nodes.modelNote.hidden = nodes.modelNote.textContent === "";
    return;
  }

  const targets = Array.isArray(model.targets) ? model.targets : [];
  const target = targets.find((item) => item.checkpoint === nodes.targetSelect.value) ?? targets[0] ?? null;
  const installed = entry.installed === true;
  const available = installed && entry.supported === true && entry.blocked !== true;
  nodes.modelControls.hidden = !installed || targets.length === 0;
  nodes.targetSelect.disabled = !available || running || busy;
  if (nodes.typeSelect !== null) {
    nodes.typeSelect.disabled = !available || running || busy;
  }
  if (nodes.contextField !== null) {
    nodes.contextField.hidden = !available;
  }
  const allowed = isAdmin() && available && !running && !busy && target !== null && target.accelerated !== true;
  nodes.modelButton.hidden = !isAdmin() || !installed || targets.length === 0;
  nodes.modelButton.disabled = !allowed;
  nodes.modelButton.textContent = target?.accelerated === true
    ? "已创建加速模型"
    : modelButtonText(entry, target);

  if (typeof task.detail === "string" && task.finishedAt > 0 && !task.running && !task.error && target?.accelerated === true) {
    nodes.modelNote.textContent = task.detail;
  } else if (!installed) {
    nodes.modelNote.textContent = "安装扩展后可为已安装的检查点模型一键创建加速模型。";
  } else if (targets.length === 0) {
    nodes.modelNote.textContent = "没有找到检查点模型；请先在 ComfyUI 模型库安装检查点或放入 ComfyUI 的 checkpoints 目录。";
  } else if (target?.accelerated === true) {
    nodes.modelNote.textContent = target.presetLabel === ""
      ? "已创建加速模型，可在模型选择器中直接使用。"
      : `已创建加速模型：${target.presetLabel}`;
  } else if (target?.engine) {
    nodes.modelNote.textContent = `已有可用 TensorRT 引擎：${target.engine}`;
  } else {
    nodes.modelNote.textContent = "";
  }
  nodes.modelNote.hidden = nodes.modelNote.textContent === "";
}

function renderEntry(entry, nodes, { running, busy }) {
  nodes.label.textContent = entry.label ?? entry.id;
  const [badgeText, badgeClass] = badgeFor(entry);
  nodes.badge.textContent = badgeText;
  nodes.badge.className = `resource-badge ${badgeClass}`;
  nodes.description.textContent = entry.description ?? "";
  nodes.description.hidden = nodes.description.textContent === "";
  nodes.note.textContent = entry.note ?? "";
  nodes.note.hidden = nodes.note.textContent === "";
  const prerequisite = prerequisiteText(entry);
  nodes.prerequisite.textContent = prerequisite;
  nodes.prerequisite.hidden = prerequisite === "";
  nodes.status.textContent = entry.status ?? "";
  nodes.status.hidden = nodes.status.textContent === "";

  const install = entry.install ?? {};
  if (install.running === true) {
    nodes.progress.textContent = [install.phase, lastLine(install.detail)].filter(Boolean).join("\n");
    nodes.progress.hidden = false;
    nodes.error.hidden = true;
  } else {
    nodes.progress.hidden = true;
    if (install.error) {
      nodes.error.textContent = `安装失败：${install.error}`;
      nodes.error.hidden = false;
    } else {
      nodes.error.hidden = true;
    }
  }

  if (nodes.installButton !== null) {
    const allowed = isAdmin()
      && entry.installable === true
      && entry.supported === true
      && entry.blocked !== true
      && entry.installed !== true
      && !running
      && !busy;
    nodes.installButton.hidden = !allowed;
    nodes.installButton.disabled = !allowed;
    nodes.installButton.textContent = install.error ? "重试安装" : `安装 ${entry.label}`;
  }
  if (nodes.attentionButton !== null) {
    const allowed = isAdmin()
      && entry.supported === true
      && entry.blocked !== true
      && !running
      && !busy;
    nodes.attentionButton.hidden = !allowed;
    nodes.attentionButton.disabled = !allowed;
    nodes.attentionButton.textContent = entry.attention?.enabled === true
      ? "停用 SageAttention"
      : "启用 SageAttention";
  }
  const actionVisible = (nodes.installButton !== null && !nodes.installButton.hidden)
    || (nodes.attentionButton !== null && !nodes.attentionButton.hidden);
  nodes.actions.hidden = !actionVisible;

  renderModel(entry, nodes, { running, busy });

}

export { createCard as createExtensionCard, renderEntry as renderExtension };
