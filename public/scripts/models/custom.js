// 自定义模型页签：检查点、组件、recipe 与 VigenFlow 模型的接入表单。

import { getJson, postJson } from "../api.js";
import { applyPresetDefaults, loadCatalog, syncChannel } from "../catalog.js";
import { el, setStatus } from "../dom.js";
import { state } from "../store.js";
import { showToast } from "../toast.js";
import { create, makeButton } from "../ui.js";
import {
  badge,
  customCheckbox,
  customSelect,
  fileField,
  modelFileOptions,
  numericField,
  sectionTitle,
  statusText,
  summary,
  textField,
  textareaField,
} from "./shared.js";
import { modelState } from "./state.js";

function buildCustomCard(preset) {
  const card = create("article", "resource-preset");
  const head = create("div", "resource-preset-head");
  head.append(create("strong", "", preset.label));
  head.append(badge(preset.family, "used"));
  card.append(head);
  const config = preset.config;
  let detail = "";
  if (preset.channel === "comfyui") {
    detail = config.checkpoint !== undefined
      ? `检查点 · ${config.checkpoint}`
      : `组件 · ${config.unet} / ${config.clip} / ${config.vae}`;
  } else if (preset.channel === "sd-cpp") {
    detail = `recipe ${config.recipe} · ${Object.entries(config.models).map(([slot, file]) => `${slot}=${file}`).join(" · ")}`;
  } else if (preset.channel === "thenoise") {
    detail = `${config.dit} · ${config.vae} · ${config.textEncoder}`;
  } else {
    detail = config.model;
  }
  card.append(create("code", "resource-path", detail));
  const channelLabels = { comfyui: "ComfyUI", "sd-cpp": "stable-diffusion.cpp", thenoise: "TheNoise", npu: "VigenFlow（NPU）" };
  card.append(create("span", "resource-meta", `${channelLabels[preset.channel] ?? preset.channel} · ${preset.promptStyle === "tags" ? "标签式" : "自然语言"} · ${preset.width}×${preset.height} · ${preset.steps} 步`));
  const actions = create("div", "resource-actions");
  actions.append(
    makeButton("编辑", "ghost tiny", () => {
      modelState.customEditing = preset;
      renderCustom();
    }),
    makeButton("删除", "ghost tiny danger-text", async () => {
      if (!window.confirm(`删除自定义模型？\n\n${preset.label}\n\n只删除自定义配置，不删除模型文件。`)) {
        return;
      }
      try {
        await postJson("/api/model-presets/delete", { id: preset.id });
        if (modelState.customEditing?.id === preset.id) {
          modelState.customEditing = null;
        }
        await reloadAfterCustomChange(preset.id);
        await loadCustom();
        setStatus("自定义模型已删除", preset.label);
        showToast("自定义模型已删除", { detail: preset.label, kind: "info" });
      } catch (error) {
        setStatus("删除自定义模型失败", error.message);
        showToast("删除自定义模型失败", { detail: error.message, kind: "error" });
      }
    }),
  );
  card.append(actions);
  return card;
}

function buildCustomForm() {
  const editing = modelState.customEditing;
  const config = editing?.config ?? {};
  const form = create("form", "custom-model-form");
  const grid = create("div", "custom-model-grid");
  grid.append(
    textField("模型名称", "label", editing?.label ?? "", "例如：SDXL Illustrious 角色模型"),
    customSelect("通道", "channel", editing?.channel ?? "comfyui", [
      ["comfyui", "ComfyUI"],
      ["sd-cpp", "stable-diffusion.cpp"],
      ["thenoise", "TheNoise"],
      ["npu", "VigenFlow（NPU）"],
    ]),
    customSelect("提示词格式", "promptStyle", editing?.promptStyle ?? "natural", [
      ["tags", "标签式"],
      ["natural", "自然语言"],
    ]),
    textField("模型系列", "family", editing?.family ?? "", "用于分组与 LoRA 兼容提示"),
    textField("说明", "note", editing?.note ?? "", "可选"),
    numericField("步数", "steps", editing?.steps ?? 20, { min: 1, max: 100, step: 1 }),
    numericField("CFG", "cfgScale", editing?.cfgScale ?? 4, { min: 0, max: 20, step: 0.1 }),
    numericField("宽度", "width", editing?.width ?? 1024, { min: 64, max: 4096, step: 16 }),
    numericField("高度", "height", editing?.height ?? 1024, { min: 64, max: 4096, step: 16 }),
    numericField("尺寸倍数", "sizeMultiple", editing?.sizeMultiple ?? 16, { min: 1, max: 128, step: 1 }),
    numericField("最大尺寸", "maxSize", editing?.maxSize ?? 1536, { min: 64, max: 4096, step: 16 }),
  );
  form.append(grid);

  const comfy = create("fieldset", "custom-channel");
  comfy.append(create("legend", "", "ComfyUI"));
  const mode = customSelect("接入方式", "comfyMode", config.checkpoint !== undefined || editing?.channel !== "comfyui" ? "checkpoint" : "components", [
    ["checkpoint", "检查点 · 使用通用工作流"],
    ["components", "组件 · UNet / CLIP / VAE + 工作流"],
  ]);
  comfy.append(mode);
  const checkpoints = fileField(
    "检查点",
    "checkpoint",
    config.checkpoint ?? "",
    modelFileOptions("comfyui", "checkpoints", true),
    "checkpoints 下的加载器名称，例如 ponyDiffusionV6XL.safetensors",
  );
  const components = create("div", "custom-channel-grid");
  components.append(
    fileField("UNet", "comfyUnet", config.unet ?? "", modelFileOptions("comfyui", "diffusion_models", true), "diffusion_models 下的加载器名称"),
    fileField("CLIP", "comfyClip", config.clip ?? "", modelFileOptions("comfyui", "text_encoders", true), "text_encoders 下的加载器名称"),
    fileField("VAE", "comfyVae", config.vae ?? "", modelFileOptions("comfyui", "vae", true), "vae 下的加载器名称"),
    fileField("文生图工作流", "textToImage", config.textToImage ?? "", modelState.customView?.workflows?.map((name) => ({ value: name, label: name })) ?? [], "workflows 目录中的 JSON"),
    fileField("参考图工作流", "referenceEdit", config.referenceEdit ?? "", modelState.customView?.workflows?.map((name) => ({ value: name, label: name })) ?? [], "可选"),
  );
  comfy.append(checkpoints, components);
  const syncMode = () => {
    const checkpoint = mode.querySelector("select").value === "checkpoint";
    checkpoints.hidden = !checkpoint;
    components.hidden = checkpoint;
  };
  mode.querySelector("select").addEventListener("change", syncMode);
  syncMode();
  form.append(comfy);

  const sd = create("fieldset", "custom-channel");
  sd.append(create("legend", "", "stable-diffusion.cpp"));
  sd.append(
    textField("Recipe", "recipe", config.recipe ?? "", "例如 sdxl-checkpoint / flux2-klein-4b"),
    textareaField("模型槽位 JSON", "models", config.models === undefined ? "" : JSON.stringify(config.models, null, 2), "{\n  \"model\": \"checkpoints/model.safetensors\"\n}"),
    customCheckbox("原生多参考图", "nativeReferences", config.nativeReferences === true),
  );
  form.append(sd);

  const thenoise = create("fieldset", "custom-channel");
  thenoise.append(create("legend", "", "TheNoise"));
  thenoise.append(
    fileField("扩散模型", "noiseDit", config.dit ?? "", modelFileOptions("workbench", "diffusion_models"), "diffusion_models/..."),
    fileField("VAE", "noiseVae", config.vae ?? "", modelFileOptions("workbench", "vae"), "vae/..."),
    fileField("文本编码器", "noiseTextEncoder", config.textEncoder ?? "", modelFileOptions("workbench", "text_encoders"), "text_encoders/..."),
    customCheckbox("支持参考图编辑", "noiseEdit", config.edit === true),
  );
  form.append(thenoise);

  const npu = create("fieldset", "custom-channel");
  npu.append(create("legend", "", "VigenFlow（NPU）"));
  npu.append(
    textField("生成模型标识", "model", config.model ?? "", "例如 krea2-turbo"),
    textField("编辑模型标识", "editModel", config.editModel ?? "", "可选"),
    numericField("参考图上限", "referenceLimit", config.referenceLimit ?? 4, { min: 0, max: 10, step: 1 }),
  );
  form.append(npu);

  const channelSelect = grid.querySelector("select[name=channel]");
  const syncChannelFields = () => {
    const channel = channelSelect.value;
    comfy.hidden = channel !== "comfyui";
    sd.hidden = channel !== "sd-cpp";
    thenoise.hidden = channel !== "thenoise";
    npu.hidden = channel !== "npu";
  };
  channelSelect.addEventListener("change", syncChannelFields);
  syncChannelFields();

  const actions = create("div", "model-config-actions");
  const status = create("span", "hint", editing === null ? "新建自定义模型" : `正在编辑：${editing.label}`);
  const save = create("button", "primary small", editing === null ? "添加模型" : "保存修改");
  save.type = "submit";
  const cancel = makeButton("取消编辑", "ghost small", () => {
    modelState.customEditing = null;
    renderCustom();
  });
  cancel.hidden = editing === null;
  actions.append(status, cancel, save);
  form.append(actions);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const channel = form.elements.channel.value;
    const body = {
      id: editing?.id,
      label: form.elements.label.value,
      channel,
      family: form.elements.family.value,
      note: form.elements.note.value,
      promptStyle: form.elements.promptStyle.value,
      steps: form.elements.steps.value,
      cfgScale: form.elements.cfgScale.value,
      width: form.elements.width.value,
      height: form.elements.height.value,
      sizeMultiple: form.elements.sizeMultiple.value,
      maxSize: form.elements.maxSize.value,
    };
    if (channel === "comfyui") {
      if (form.elements.comfyMode.value === "checkpoint") {
        body.checkpoint = form.elements.checkpoint.value;
      } else {
        body.unet = form.elements.comfyUnet.value;
        body.clip = form.elements.comfyClip.value;
        body.vae = form.elements.comfyVae.value;
        body.textToImage = form.elements.textToImage.value;
        body.referenceEdit = form.elements.referenceEdit.value;
      }
    } else if (channel === "sd-cpp") {
      body.recipe = form.elements.recipe.value;
      body.models = form.elements.models.value;
      body.nativeReferences = form.elements.nativeReferences.checked;
    } else if (channel === "thenoise") {
      body.dit = form.elements.noiseDit.value;
      body.vae = form.elements.noiseVae.value;
      body.textEncoder = form.elements.noiseTextEncoder.value;
      body.edit = form.elements.noiseEdit.checked;
    } else {
      body.model = form.elements.model.value;
      body.editModel = form.elements.editModel.value;
      body.referenceLimit = form.elements.referenceLimit.value;
    }
    save.disabled = true;
    status.textContent = "正在保存…";
    try {
      const saved = await postJson("/api/model-presets/save", body);
      modelState.customEditing = saved;
      await reloadAfterCustomChange(saved.id);
      await loadCustom();
      setStatus("自定义模型已保存", saved.label);
      showToast("自定义模型已保存", { detail: `${saved.label} 已加入模型列表`, kind: "success" });
    } catch (error) {
      save.disabled = false;
      status.textContent = error.message;
      setStatus("自定义模型保存失败", error.message);
      showToast("自定义模型保存失败", { detail: error.message, kind: "error" });
    }
  });

  return form;
}

async function quickAddCheckpoint(checkpoint, label) {
  statusText(`正在接入 ${label}…`);
  try {
    const saved = await postJson("/api/model-presets/save", {
      label,
      channel: "comfyui",
      family: "ComfyUI 检查点",
      note: "从已安装检查点快速接入，可在自定义模型中继续调整参数。",
      promptStyle: "tags",
      steps: 20,
      cfgScale: 7,
      width: 1024,
      height: 1024,
      sizeMultiple: 64,
      maxSize: 2048,
      checkpoint,
    });
    modelState.customEditing = saved;
    await reloadAfterCustomChange(saved.id);
    await loadCustom();
    setStatus("自定义模型已添加", saved.label);
    showToast("自定义模型已添加", { detail: saved.label, kind: "success" });
  } catch (error) {
    statusText(`接入失败：${error.message}`);
    setStatus("自定义模型添加失败", error.message);
    showToast("自定义模型添加失败", { detail: error.message, kind: "error" });
  }
}

function buildQuickCheckpoints() {
  const options = modelFileOptions("comfyui", "checkpoints", true);
  const used = new Set(
    (modelState.customView?.items ?? [])
      .filter((preset) => preset.channel === "comfyui" && preset.config.checkpoint !== undefined)
      .map((preset) => preset.config.checkpoint),
  );
  const available = options.filter((option) => !used.has(option.value));
  if (available.length === 0) {
    return null;
  }
  const section = create("section", "custom-quick");
  section.append(sectionTitle("快速接入 ComfyUI 检查点", "自动使用通用检查点工作流"));
  const list = create("div", "custom-quick-list");
  for (const option of available.slice(0, 24)) {
    const label = option.value.replace(/\.[^.]+$/, "");
    const button = makeButton(`+ ${label}`, "ghost tiny", () => {
      void quickAddCheckpoint(option.value, label);
    });
    button.title = option.label;
    list.append(button);
  }
  section.append(list);
  return section;
}

export function renderCustom() {
  el.modelBody.innerHTML = "";
  if (modelState.customView === null) {
    el.modelBody.append(create("p", "resource-empty", "正在读取自定义模型…"));
    return;
  }
  el.modelBody.append(
    summary(
      `${modelState.customView.items.length} 个自定义模型`,
      "接入已安装的检查点、组件、recipe 或 VigenFlow 模型。",
    ),
  );
  const quick = buildQuickCheckpoints();
  if (quick !== null) {
    el.modelBody.append(quick);
  }
  el.modelBody.append(sectionTitle("已接入模型"));
  if (modelState.customView.items.length === 0) {
    el.modelBody.append(create("p", "resource-empty", "还没有自定义模型。"));
  } else {
    const list = create("div", "custom-model-list");
    for (const preset of modelState.customView.items) {
      list.append(buildCustomCard(preset));
    }
    el.modelBody.append(list);
  }
  el.modelBody.append(sectionTitle(modelState.customEditing === null ? "新增自定义模型" : "编辑自定义模型", "配置保存在 config/models.json"));
  el.modelBody.append(buildCustomForm());
}

export async function loadCustom() {
  const ticket = ++modelState.customRequest;
  statusText("正在读取自定义模型…");
  try {
    const [payload, models] = await Promise.all([
      getJson("/api/model-presets"),
      getJson("/api/models"),
    ]);
    if (ticket !== modelState.customRequest) {
      return;
    }
    modelState.customView = {
      items: Array.isArray(payload.items) ? payload.items : [],
      workflows: Array.isArray(payload.workflows) ? payload.workflows : [],
    };
    modelState.baseView = models;
    if (modelState.activeTab === "custom") {
      renderCustom();
      statusText("自定义模型已就绪");
    }
  } catch (error) {
    statusText(`自定义模型读取失败：${error.message}`);
    setStatus("自定义模型读取失败", error.message);
  }
}

async function reloadAfterCustomChange(touchedId = null) {
  const changed = await loadCatalog();
  if (changed || (touchedId !== null && touchedId === state.presetId)) {
    applyPresetDefaults();
  }
  await syncChannel();
}
