// 工作流主视图：模型模板库、通用起步模板与 ComfyUI 工作流管理。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { writeSettings } from "../core/settings.js";
import { isAdmin } from "../core/session.js";
import { MODES, availablePresets, state } from "../core/store.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { setView } from "../core/views.js";
import { selectModelPreset } from "../generation/catalog/model-select.js";
import { syncChannel, syncUi } from "../generation/catalog/sync.js";
import { openEnginePanel } from "../engines/index.js";
import { openModelManager } from "../models/manager.js";
import { openCustomEditor } from "../models/custom/editor.js";
import { openWorkflowEditor } from "./editor.js";
import { buildWorkflowLibrary } from "./library.js";
import { buildTemplatesSection, templateModeLabel } from "./templates.js";

let rendering = false;
let queued = false;
let feedbackBox = null;
let currentData = {
  workflows: [],
  templates: [],
  scaffolds: [],
  channels: [],
  modes: [],
};

function buildHeader(templateCount, workflowCount) {
  const head = create("div", "view-head workflow-view-head");
  const copy = create("div", "view-head-copy");
  copy.append(
    create("h2", "", "工作流与模板"),
    create(
      "p",
      "hint",
      "按模型选择模板一键开始，或创建、编辑和管理自己的 ComfyUI API 工作流；没有专属模板的模型也可以从通用检查点/组件工作流开始。",
    ),
  );
  const actions = create("div", "workflow-view-actions");
  const customModel = makeButton("新建自定义模型", "ghost small", () => {
    void openCustomEditor().catch((error) => {
      showFeedback({ title: "无法打开模型编辑器", message: error.message, kind: "error" });
    });
  });
  customModel.title = "为任意模型创建运行方式（ComfyUI / stable-diffusion.cpp / TheNoise / VigenFlow）";
  actions.append(customModel);
  head.append(copy, create("span", "counter", `${templateCount} 个模板 · ${workflowCount} 个工作流`), actions);
  return head;
}

function clearFeedback() {
  if (feedbackBox === null) {
    return;
  }
  feedbackBox.hidden = true;
  feedbackBox.replaceChildren();
  feedbackBox.classList.remove("warn", "error");
}

function handleFeedbackAction(action) {
  clearFeedback();
  if (action.id === "open-engine") {
    void openEnginePanel();
    return;
  }
  if (action.id === "open-model-manager") {
    openModelManager("base", null, {
      filter: typeof action.channel === "string" && action.channel !== "" ? `channel:${action.channel}` : undefined,
    });
    return;
  }
  if (action.id === "open-comfy-library") {
    openModelManager("base", null, { section: "comfy" });
  }
}

function showFeedback(feedback) {
  if (feedbackBox === null) {
    return;
  }
  if (feedback === null) {
    clearFeedback();
    return;
  }
  feedbackBox.hidden = false;
  feedbackBox.classList.toggle("warn", feedback.kind !== "error");
  feedbackBox.classList.toggle("error", feedback.kind === "error");
  feedbackBox.replaceChildren();
  const copy = create("div", "workflow-feedback-copy");
  copy.append(create("strong", "", feedback.title ?? "提示"));
  if (typeof feedback.message === "string" && feedback.message !== "") {
    copy.append(create("p", "", feedback.message));
  }
  feedbackBox.append(copy);
  const actions = create("div", "workflow-feedback-actions");
  for (const action of feedback.actions ?? []) {
    actions.append(makeButton(action.label ?? "打开", "ghost small", () => handleFeedbackAction(action)));
  }
  actions.append(makeButton("关闭", "ghost tiny", clearFeedback));
  feedbackBox.append(actions);
}

function applyTemplateDefaults(defaults) {
  if (defaults === null || typeof defaults !== "object") {
    return;
  }
  for (const [key, control] of [
    ["width", el.width],
    ["height", el.height],
    ["steps", el.steps],
    ["cfgScale", el.cfg],
  ]) {
    if (Number.isFinite(defaults[key])) {
      control.value = String(defaults[key]);
    }
  }
  if (Number.isFinite(defaults.strength)) {
    el.denoisingStrength.value = String(defaults.strength);
  }
  if (defaults.fixedBatch === true) {
    el.count.value = "1";
  }
}

function applyPresetSelection({ presetId, mode, defaults, title }) {
  const preset = availablePresets().find((item) => item.id === presetId);
  if (preset === undefined) {
    showFeedback({
      title: `${title} 暂不可用`,
      message: "当前没有可直接运行的对应模型。请先在模型管理或引擎管理中准备模型文件与权重。",
      actions: [{ id: "open-model-manager", label: "打开模型管理" }],
    });
    return false;
  }
  if (!selectModelPreset(presetId)) {
    showFeedback({
      title: `${title} 暂不可用`,
      message: "模型选择器未接受该模型，请刷新页面后重试。",
    });
    return false;
  }
  if (typeof mode === "string" && MODES[mode] !== undefined) {
    state.mode = mode;
  }
  applyTemplateDefaults(defaults);
  writeSettings();
  syncUi();
  void syncChannel();
  setView("create");
  const modeLabel = MODES[state.mode]?.label ?? state.mode;
  setStatus(`已应用模板：${title}`, `${preset.label} · ${modeLabel}`);
  showToast("已应用模板", { detail: `${preset.label} · ${modeLabel}`, kind: "success" });
  return true;
}

async function useTemplate(template, mode) {
  try {
    const result = await postJson("/api/workflows/templates/apply", { id: template.id, mode });
    if (result.action === "preset") {
      if (result.available !== true) {
        showFeedback({
          title: `${template.title} 暂不可用`,
          message: result.availability?.message || result.message || "缺少可用的模型或引擎。",
          actions: result.availability?.actions ?? [],
          kind: "warn",
        });
        return;
      }
      applyPresetSelection({
        presetId: result.presetId,
        mode: result.mode,
        defaults: result.defaults,
        title: template.title,
      });
      return;
    }
    if (result.action === "custom-draft") {
      if (result.availability?.status === "unsupported") {
        showFeedback({
          title: `${template.title}当前不可用`,
          message: result.availability.message || "当前平台不提供该引擎。",
          actions: result.availability.actions ?? [],
        });
        return;
      }
      clearFeedback();
      await openCustomEditor(null, result.draft, {
        intent: {
          templateId: template.id,
          title: template.title,
          mode: result.mode,
          defaults: result.defaults,
        },
      });
      setStatus(`已打开模型配置：${template.title}`, "确认模型文件与工作流后保存，即可开始生成");
      return;
    }
    showFeedback({ title: "无法使用模板", message: "服务端返回了未知的模板操作。", kind: "error" });
  } catch (error) {
    showFeedback({ title: "无法使用模板", message: error.message, kind: "error" });
    showToast("无法使用模板", { detail: error.message, kind: "error" });
  }
}

async function createWorkflowFromScaffold() {
  try {
    await openWorkflowEditor({
      mode: "create",
      admin: isAdmin(),
      scaffolds: currentData.scaffolds,
      channels: currentData.channels,
      modes: currentData.modes,
      onSaved: () => void renderWorkflowPage(),
    });
  } catch (error) {
    showFeedback({ title: "无法打开工作流编辑器", message: error.message, kind: "error" });
    showToast("无法打开工作流编辑器", { detail: error.message, kind: "error" });
  }
}

async function copyAndEditTemplate(template, mode) {
  const workflowName = template.workflows?.[mode] ?? template.workflow;
  if (typeof workflowName !== "string" || workflowName === "") {
    showFeedback({ title: `${template.title} 没有可编辑的工作流`, message: "该模板不包含 ComfyUI API 工作流。", kind: "warn" });
    return;
  }
  try {
    let targetName = workflowName;
    if (template.source === "user") {
      targetName = workflowName;
    } else {
      const modeLabel = template.modes.length > 1 ? `（${templateModeLabel(template, mode)}）` : "";
      const created = await postJson("/api/workflows/copy", {
        name: workflowName,
        title: `${template.title}${modeLabel} 副本`,
      });
      targetName = created.name;
      showToast("已复制为我的工作流", { detail: `${created.metadata?.title ?? ""}（${targetName}）`, kind: "success" });
      document.dispatchEvent(new CustomEvent("workflows-changed"));
    }
    await openWorkflowEditor({
      mode: "edit",
      name: targetName,
      admin: isAdmin(),
      scaffolds: currentData.scaffolds,
      channels: currentData.channels,
      modes: currentData.modes,
      onSaved: () => void renderWorkflowPage(),
    });
  } catch (error) {
    showFeedback({ title: "复制并编辑工作流失败", message: error.message, kind: "error" });
    showToast("复制并编辑工作流失败", { detail: error.message, kind: "error" });
  }
}

function buildScaffoldBar() {
  const bar = create("div", "workflow-scaffold-bar");
  const copy = create("div", "workflow-scaffold-copy");
  copy.append(
    create("strong", "", "没有找到合适的模型模板？"),
    create(
      "p",
      "hint",
      "从通用检查点 / 通用组件工作流开始，绑定任意模型文件即可使用；非 ComfyUI 模型也可以直接新建自定义模型（stable-diffusion.cpp、TheNoise、VigenFlow）。",
    ),
  );
  const actions = create("div", "workflow-scaffold-actions");
  const createFlow = makeButton("从通用模板新建工作流", "primary small", () => void createWorkflowFromScaffold());
  if (!isAdmin()) {
    createFlow.disabled = true;
    createFlow.title = "工作流属于当前机器，只有管理员可以创建";
  }
  const createModel = makeButton("新建自定义模型", "ghost small", () => {
    void openCustomEditor().catch((error) => {
      showFeedback({ title: "无法打开模型编辑器", message: error.message, kind: "error" });
    });
  });
  actions.append(createFlow, createModel);
  bar.append(copy, actions);
  return bar;
}

function renderPage() {
  const container = el.workflowPage;
  const previousScroll = container.scrollTop;
  const fragment = document.createDocumentFragment();
  fragment.append(buildHeader(currentData.templates.length, currentData.workflows.length));
  feedbackBox = create("div", "workflow-feedback");
  feedbackBox.hidden = true;
  feedbackBox.setAttribute("role", "status");
  feedbackBox.setAttribute("aria-live", "polite");
  fragment.append(feedbackBox);
  fragment.append(buildScaffoldBar());
  fragment.append(buildTemplatesSection(currentData.templates, {
    onUse: useTemplate,
    onCopyEdit: copyAndEditTemplate,
    onEditWorkflow: copyAndEditTemplate,
  }));
  fragment.append(buildWorkflowLibrary(currentData.workflows, {
    templates: currentData.templates,
    scaffolds: currentData.scaffolds,
    channels: currentData.channels,
    modes: currentData.modes,
  }));
  container.replaceChildren(fragment);
  container.scrollTop = previousScroll;
}

async function renderWorkflowPage() {
  if (rendering) {
    queued = true;
    return;
  }
  rendering = true;
  const container = el.workflowPage;
  if (container.childElementCount === 0) {
    container.replaceChildren(create("p", "resource-empty", "正在读取工作流模板…"));
  }
  try {
    const payload = await getJson("/api/workflows");
    currentData = {
      workflows: Array.isArray(payload.items) ? payload.items : [],
      templates: Array.isArray(payload.templates) ? payload.templates : [],
      scaffolds: Array.isArray(payload.scaffolds) ? payload.scaffolds : [],
      channels: Array.isArray(payload.channels) ? payload.channels : [],
      modes: Array.isArray(payload.modes) ? payload.modes : [],
    };
    renderPage();
  } catch (error) {
    const box = create("div", "workflow-error");
    box.append(
      create("p", "resource-empty", `工作流与模板读取失败：${error.message}`),
      makeButton("重试", "primary small", () => void renderWorkflowPage()),
    );
    container.replaceChildren(buildHeader(0, 0), box);
  } finally {
    rendering = false;
    if (queued) {
      queued = false;
      void renderWorkflowPage();
    }
  }
}

export function startWorkflowPage() {
  document.addEventListener("view-change", (event) => {
    if (event.detail === "workflows") {
      void renderWorkflowPage();
    }
  });
  document.addEventListener("workflows-changed", () => {
    if (state.view === "workflows") {
      void renderWorkflowPage();
    }
  });
  document.addEventListener("workflow-feedback", (event) => {
    if (state.view === "workflows" && event.detail !== null && typeof event.detail === "object") {
      showFeedback(event.detail);
    }
  });
  document.addEventListener("model-base-stale", () => {
    if (state.view === "workflows") {
      void renderWorkflowPage();
    }
  });
  document.addEventListener("template-model-created", (event) => {
    const detail = event.detail;
    if (detail === null || typeof detail !== "object" || typeof detail.presetId !== "string") {
      return;
    }
    applyPresetSelection({
      presetId: detail.presetId,
      mode: detail.mode,
      defaults: detail.defaults,
      title: typeof detail.title === "string" && detail.title !== "" ? detail.title : "模型模板",
    });
  });
}
