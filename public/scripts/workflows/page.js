// 工作流主视图：模型模板库与 ComfyUI 工作流文件管理。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { writeSettings } from "../core/settings.js";
import { MODES, availablePresets, state } from "../core/store.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { setView } from "../core/views.js";
import { selectModelPreset } from "../generation/catalog/model-select.js";
import { syncChannel, syncUi } from "../generation/catalog/sync.js";
import { openEnginePanel } from "../engines/index.js";
import { openModelManager } from "../models/manager.js";
import { openCustomEditor } from "../models/custom/editor.js";
import { buildWorkflowLibrary } from "./library.js";
import { buildTemplatesSection } from "./templates.js";

let rendering = false;
let queued = false;
let feedbackBox = null;
let currentData = { workflows: [], templates: [] };

function buildHeader(templateCount, workflowCount) {
  const head = create("div", "view-head workflow-view-head");
  const copy = create("div", "view-head-copy");
  copy.append(
    create("h2", "", "工作流与模板"),
    create(
      "p",
      "hint",
      "按模型选择模板一键开始，或管理 ComfyUI API 工作流文件；模板会带上模型、生成模式与推荐参数。",
    ),
  );
  head.append(copy, create("span", "counter", `${templateCount} 个模板 · ${workflowCount} 个工作流`));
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
          title: `${template.title} 当前不可用`,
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
  fragment.append(buildTemplatesSection(currentData.templates, { onUse: useTemplate }));
  fragment.append(buildWorkflowLibrary(currentData.workflows, { templates: currentData.templates }));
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
