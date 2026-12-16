// 从已安装的 ComfyUI 检查点快速接入自定义模型。
import { getJson, postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { closeModelEditor, sectionTitle } from "../shared.js";
import { modelState } from "../state.js";
import { reloadAfterCustomChange } from "./data.js";

async function quickAddCheckpoint(checkpoint, label) {


  try {
    const saved = await postJson("/api/models/custom/save", {
      label,
      channel: "comfyui",
      family: label,
      note: "从已安装检查点快速接入，可在自定义模型中继续调整参数。",
      promptStyle: "tags",
      steps: 20,
      cfgScale: 7,
      width: 1024,
      height: 1024,
      sizeMultiple: 64,
      minSize: 64,
      maxSize: 2048,
      checkpoint,
    });
    modelState.customEditing = null;
    closeModelEditor();
    await reloadAfterCustomChange(saved.id);
    setStatus("自定义模型已添加", saved.label);
    showToast("自定义模型已添加", { detail: saved.label, kind: "success" });
  } catch (error) {
    setStatus("自定义模型添加失败", error.message);
    showToast("自定义模型添加失败", { detail: error.message, kind: "error" });
  }
}

export function buildQuickCheckpoints() {
  const used = new Set(
    (modelState.customView?.items ?? [])
      .filter((preset) => preset.channel === "comfyui" && preset.config.checkpoint !== undefined)
      .map((preset) => preset.config.checkpoint),
  );
  const section = create("section", "custom-quick");
  section.append(sectionTitle("快速接入 ComfyUI 检查点", "自动使用通用检查点工作流"));
  const list = create("div", "custom-quick-list");
  section.append(list);
  void (async () => {
    try {
      const payload = await getJson("/api/models/files?root=comfyui&category=checkpoints&limit=100&usage=0");
      const options = (payload.items ?? [])
        .map((item) => ({
          value: item.path.replace(/^checkpoints\//, ""),
          label: item.path,
        }))
        .filter((option) => !used.has(option.value))
        .slice(0, 24);
      for (const option of options) {
        const label = option.value.replace(/\.[^.]+$/, "");
        const button = makeButton(`+ ${label}`, "ghost tiny", () => {
          void quickAddCheckpoint(option.value, label);
        });
        button.title = option.label;
        list.append(button);
      }
      section.hidden = options.length === 0;
    } catch {
      section.hidden = true;
    }
  })();
  return section;
}
