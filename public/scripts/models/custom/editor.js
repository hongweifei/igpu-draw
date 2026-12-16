// 打开自定义模型编辑器与删除自定义运行方式。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { showToast } from "../../core/toast.js";
import { create } from "../../core/ui.js";
import { openModelEditor } from "../shared.js";
import { modelState } from "../state.js";
import { ensureCustomData, reloadAfterCustomChange } from "./data.js";
import { buildCustomForm } from "./form.js";
import { buildQuickCheckpoints } from "./quick-add.js";

export async function openCustomEditor(presetId = null, draft = null, options = {}) {

  try {
    await ensureCustomData();
  } catch (error) {
    setStatus("自定义模型读取失败", error.message);
    return;
  }
  const editing = presetId === null
    ? null
    : modelState.customView.items.find((item) => item.id === presetId) ?? null;
  if (presetId !== null && editing === null) {
    setStatus("自定义模型不存在", presetId);
    return;
  }
  modelState.customEditing = editing;
  modelState.customDraft = editing === null ? draft : null;
  modelState.customIntent = editing === null && draft !== null ? (options.intent ?? null) : null;
  const content = create("div", "model-editor-content");
  if (editing === null && draft === null) {
    const quick = buildQuickCheckpoints();
    if (quick !== null) {
      content.append(quick);
    }
  }
  content.append(buildCustomForm());
  const componentDraft = draft !== null
    && draft.channel === "comfyui"
    && (draft.config?.unet !== undefined || draft.config?.clip !== undefined || draft.config?.vae !== undefined);
  const intent = modelState.customIntent;
  const title = editing !== null
    ? "编辑模型"
    : intent !== null
      ? "配置模板模型"
      : draft !== null
        ? (componentDraft ? "配置 ComfyUI 运行方式" : "从模型文件接入")
        : "新建模型";
  const hint = editing !== null
    ? editing.label
    : intent !== null
      ? `按模板「${intent.title ?? draft?.label ?? "模型模板"}」确认模型文件、工作流与默认参数后保存。`
      : draft !== null
        ? (componentDraft
          ? "文件已就位；确认自动匹配的 CLIP、VAE 与 API 工作流后加入 iGPU Draw。"
          : "确认模型名称、系列、运行方式与预填路径后保存。")
        : "把已安装的权重接入为模型的一种运行方式。";
  openModelEditor(title, hint, content);
}

export async function deleteCustomPreset(preset) {
  if (!window.confirm(`删除自定义模型？\n\n${preset.label}\n\n只删除自定义配置，不删除模型文件。`)) {
    return;
  }
  try {
    await postJson("/api/models/custom/delete", { id: preset.id });
    await reloadAfterCustomChange(preset.id);
    setStatus("自定义模型已删除", preset.label);
    showToast("自定义模型已删除", { detail: preset.label, kind: "info" });
  } catch (error) {
    setStatus("删除自定义模型失败", error.message);
    showToast("删除自定义模型失败", { detail: error.message, kind: "error" });
  }
}
