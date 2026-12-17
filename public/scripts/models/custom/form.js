// 自定义模型编辑表单：基础信息、通用通道配置与保存。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { state } from "../../core/store.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import {
  customCheckbox,
  customSelect,
  fileField,
  modelFileOptions,
  numericField,
  textField,
  textareaField,
} from "../form.js";
import { closeModelEditor } from "../shared.js";
import { modelState } from "../state.js";
import { buildComfyFields } from "./comfy-form.js";
import { reloadAfterCustomChange } from "./data.js";


export function buildCustomForm() {

  const editing = modelState.customEditing;
  const draft = modelState.customDraft;
  const source = editing ?? draft;
  const config = source?.config ?? {};
  const hardware = state.catalog.hardware;
  const supports = hardware?.supports;
  const noiseSupported = source?.channel === "thenoise"
    || supports === undefined
    || supports.cuda === true
    || supports.rocm === true;
  const npuSupported = source?.channel === "npu"
    || supports === undefined
    || supports.npu === true;
  const channelOptions = [
    ["comfyui", "ComfyUI"],
    ["sd-cpp", "stable-diffusion.cpp"],
    ...(noiseSupported ? [["thenoise", "TheNoise"]] : []),
    ...(npuSupported ? [["npu", "VigenFlow（NPU）"]] : []),
  ];
  const componentMode = source?.channel === "comfyui"
    && (config.unet !== undefined || config.clip !== undefined || config.vae !== undefined);
  const workflowMode = source?.channel === "comfyui" && config.workflowOnly === true;
  const guideInfo = source?.guide !== null && typeof source?.guide === "object" ? source.guide : null;
  const form = create("form", "custom-model-form");
  form.addEventListener("invalid", () => {
    const advanced = form.querySelector(".custom-advanced");
    if (advanced !== null) {
      advanced.open = true;
    }
  }, true);
  if (componentMode || workflowMode) {
    const guide = create("section", "comfy-attach-guide");
    guide.append(create("strong", "", workflowMode
      ? "ComfyUI API 工作流说明"
      : guideInfo?.title ?? "ComfyUI 组件模型说明"));
    guide.append(create(
      "p",
      "hint",
      workflowMode
        ? "直接运行一个完整的 API 工作流，工作流内的模型加载器保持原样；适合 Nunchaku 等使用专用加载节点的加速工作流。"
        : guideInfo?.detail
          ?? "文件已经下载到 ComfyUI，ComfyUI Desktop 的工作流模板可以直接使用。这里只为 iGPU Draw 创建运行方式：需要同一模板的 CLIP、VAE 和一个 API 格式工作流；参数可以在高级参数中调整。",
    ));
    form.append(guide);
  }
  const basicGrid = create("div", "custom-model-grid");
  const channelField = customSelect("通道", "channel", source?.channel ?? "comfyui", channelOptions);
  if (componentMode || workflowMode) {
    channelField.hidden = true;
  }
  basicGrid.append(
    textField("模型名称", "label", source?.label ?? "", "例如：SDXL Illustrious 角色模型"),
    channelField,
    textField("模型系列", "family", source?.family ?? "", "同一模型的多种运行方式填写相同系列"),
    textField("说明", "note", source?.note ?? "", "可选"),
  );
  form.append(basicGrid);

  const advanced = create("details", "custom-advanced");
  advanced.append(create("summary", "", "高级参数（只影响 iGPU Draw 的默认生成设置）"));
  advanced.append(create(
    "p",
    "hint",
    "这些值保存为这个运行方式的默认参数，不会修改 ComfyUI 工作流。模型没有特殊要求时保留默认值即可。",
  ));
  const promptStyle = customSelect("提示词格式", "promptStyle", source?.promptStyle ?? "natural", [
    ["tags", "标签式"],
    ["natural", "自然语言"],
  ]);
  promptStyle.append(create("span", "hint", "标签式适合动漫模型和触发词；自然语言适合完整句子描述。"));
  const grid = create("div", "custom-model-grid");
  grid.append(
    promptStyle,
    numericField("步数", "steps", source?.steps ?? 20, {
      min: 1,
      max: 100,
      step: 1,
      hint: "采样步数；越高越慢，常用 8 到 30 步。",
    }),
    numericField("CFG", "cfgScale", source?.cfgScale ?? 4, {
      min: 0,
      max: 20,
      step: 0.1,
      hint: "提示词约束强度；越高越贴近提示词，常用 1 到 7。",
    }),
    numericField("宽度", "width", source?.width ?? 1024, {
      min: 64,
      max: 4096,
      step: 16,
      hint: "生成图片的默认宽度。",
    }),
    numericField("高度", "height", source?.height ?? 1024, {
      min: 64,
      max: 4096,
      step: 16,
      hint: "生成图片的默认高度。",
    }),
    numericField("尺寸倍数", "sizeMultiple", source?.sizeMultiple ?? 16, {
      min: 1,
      max: 128,
      step: 1,
      hint: "宽高需要按这个倍数对齐，通常为 16 或 64。",
    }),
    numericField("最小尺寸", "minSize", source?.minSize ?? 64, {
      min: 16,
      max: 4096,
      step: 16,
      hint: "参数面板允许的最小边长。",
    }),
    numericField("最大尺寸", "maxSize", source?.maxSize ?? 1536, {
      min: 64,
      max: 4096,
      step: 16,
      hint: "参数面板允许的最大边长。",
    }),
  );
  advanced.append(grid);
  form.append(advanced);

  const comfy = buildComfyFields(form, source, config, { componentMode, workflowMode });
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

  const channelSelect = basicGrid.querySelector("select[name=channel]");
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
  const status = create(
    "span",
    "hint",
    editing !== null
      ? `正在编辑：${editing.label}`
      : draft !== null
        ? (componentMode || workflowMode ? "配置 ComfyUI 运行方式" : "从模型文件接入")
        : "新建自定义模型",
  );
  const save = create(
    "button",
    "primary small",
    editing === null
      ? (componentMode || workflowMode ? "加入 iGPU Draw" : "添加模型")
      : "保存修改",
  );
  save.type = "submit";
  const cancel = makeButton("取消", "ghost small", () => {
    modelState.customEditing = null;
    modelState.customIntent = null;
    closeModelEditor();
  });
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
      minSize: form.elements.minSize.value,
      maxSize: form.elements.maxSize.value,
    };
    if (channel === "comfyui") {
      const accessMode = form.elements.comfyMode.value;
      if (accessMode === "workflow") {
        body.workflowOnly = true;
        body.textToImage = form.elements.workflowOnlyText.value;
        body.referenceEdit = form.elements.workflowOnlyReference.value;
        body.inpaint = form.elements.workflowOnlyInpaint.value;
      } else {
        body.accelerator = form.elements.accelerator.value;
        body.acceleratorModelType = form.elements.acceleratorModelType.value;
        body.acceleratorContext = form.elements.acceleratorContext.checked;
        body.acceleratorEngine = config.acceleratorEngine ?? "";
        if (accessMode === "checkpoint") {
          body.checkpoint = form.elements.checkpoint.value;
          body.textToImage = form.elements.textToImage.value.trim();
          body.referenceEdit = form.elements.referenceEdit.value.trim();
          body.inpaint = form.elements.inpaint.value.trim();
        } else {
          body.unet = form.elements.comfyUnet.value;
          body.clip = form.elements.comfyClip.value;
          body.clip2 = form.elements.comfyClip2?.value.trim() ?? "";
          body.vae = form.elements.comfyVae.value;
          body.clipType = form.elements.comfyClipType.value.trim();
          body.textToImage = form.elements.textToImage.value;
          body.referenceEdit = form.elements.referenceEdit.value;
          body.inpaint = form.elements.inpaint.value;
        }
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
      const saved = await postJson("/api/models/custom/save", body);
      const intent = modelState.customIntent;
      modelState.customEditing = null;
      modelState.customDraft = null;
      modelState.customIntent = null;
      closeModelEditor();
      await reloadAfterCustomChange(saved.id);
      setStatus("自定义模型已保存", saved.label);
      showToast("自定义模型已保存", { detail: `${saved.label} 已加入模型列表`, kind: "success" });
      if (intent !== null && intent !== undefined) {
        document.dispatchEvent(new CustomEvent("template-model-created", {
          detail: {
            templateId: intent.templateId ?? "",
            title: intent.title ?? saved.label,
            presetId: saved.id,
            mode: intent.mode ?? "generations",
            defaults: intent.defaults ?? {},
          },
        }));
      }
    } catch (error) {
      save.disabled = false;
      status.textContent = error.message;
      setStatus("自定义模型保存失败", error.message);
      showToast("自定义模型保存失败", { detail: error.message, kind: "error" });
    }
  });

  return form;
}
