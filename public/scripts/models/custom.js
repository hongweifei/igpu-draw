// 自定义模型编辑器：把检查点、组件、recipe 或 VigenFlow 模型接入为运行方式。

import { getJson, postJson } from "../core/api.js";
import { applyPresetDefaults, loadCatalog, syncChannel } from "../generation/catalog.js";
import { setStatus } from "../core/dom.js";
import { setView } from "../core/views.js";
import { state } from "../core/store.js";
import { isAdmin } from "../core/session.js";
import { showToast } from "../core/toast.js";
import { closeSettings } from "../settings/index.js";
import { create, makeButton } from "../core/ui.js";
import {
  componentTextWorkflow,
  customCheckbox,
  customSelect,
  fileField,
  modelFileOptions,
  numericField,
  openModelEditor,
  closeModelEditor,
  sectionTitle,
  textField,
  textareaField,
} from "./shared.js";
import { modelState } from "./state.js";
import { buildNunchakuInstallCard } from "./nunchaku-install.js";

async function ensureCustomData() {
  const [payload, workflowPayload, models] = await Promise.all([
    getJson("/api/models/custom"),
    getJson("/api/workflows"),
    getJson("/api/models"),
  ]);
  const workflowItems = Array.isArray(workflowPayload.items) ? workflowPayload.items : [];
  modelState.customView = {
    items: Array.isArray(payload.items) ? payload.items : [],
    workflows: workflowItems.map((item) => item.name),
    workflowItems,
  };
  modelState.baseView = models;
}

export async function reloadAfterCustomChange(touchedId = null) {
  const changed = await loadCatalog();
  if (changed || (touchedId !== null && touchedId === state.presetId)) {
    applyPresetDefaults();
  }
  await syncChannel();
  document.dispatchEvent(new CustomEvent("model-base-stale"));
}

function buildCustomForm() {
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

  const comfy = create("fieldset", "custom-channel");
  comfy.append(create("legend", "", "ComfyUI"));
  const companionGroups = Array.isArray(source?.companions?.groups) ? source.companions.groups : [];
  const workflowItems = (modelState.customView?.workflowItems ?? []).filter((item) => item.valid === true);
  const workflowOptions = (bindings) => workflowItems
    .filter((item) => bindings.every((binding) => (item.bindings?.bindings ?? []).includes(binding)))
    .map((item) => ({ value: item.name, label: item.name }));
  const componentWorkflowItems = workflowItems.filter((item) =>
    ["UNet", "CLIP", "VAE"].every((binding) => (item.bindings?.bindings ?? []).includes(binding)));
  const toWorkflowOptions = (items) => items.map((item) => ({ value: item.name, label: item.name }));
  const componentWorkflows = toWorkflowOptions(componentWorkflowItems);
  const textWorkflowOptions = toWorkflowOptions(componentWorkflowItems.filter((item) => {
    const bindings = item.bindings?.bindings ?? [];
    return !bindings.includes("参考图") && !bindings.includes("蒙版");
  }));
  const referenceWorkflowOptions = toWorkflowOptions(componentWorkflowItems.filter((item) => {
    const bindings = item.bindings?.bindings ?? [];
    return bindings.includes("参考图") && !bindings.includes("蒙版");
  }));
  const initialMode = config.workflowOnly === true
    ? "workflow"
    : config.checkpoint !== undefined || source?.channel !== "comfyui" ? "checkpoint" : "components";
  const mode = customSelect("接入方式", "comfyMode", initialMode, [
    ["checkpoint", "检查点 · 使用通用工作流"],
    ["components", "组件 · UNet / CLIP / VAE + 工作流"],
    ["workflow", "工作流 · 直接运行完整 API 工作流"],
  ]);
  if (componentMode || workflowMode) {
    mode.hidden = true;
  }
  comfy.append(mode);
  const matchSection = create("div", "comfy-attach-match");
  let templateSelect = null;
  if (companionGroups.length > 1) {
    const initial = companionGroups.find((group) => group.title === source?.templateTitle)?.title
      ?? companionGroups[0].title;
    templateSelect = customSelect(
      "匹配模板",
      "comfyTemplate",
      initial,
      companionGroups.map((group) => [group.title, group.title]),
    );
    matchSection.append(templateSelect);
  } else if (companionGroups.length === 1) {
    matchSection.append(create("p", "hint", `匹配模板：${companionGroups[0].title}`));
  }
  const matchStatus = create("p", "hint comfy-attach-status", "");
  const companionActions = create("div", "comfy-attach-actions");
  matchSection.append(matchStatus, companionActions);
  comfy.append(matchSection);
  const checkpoints = fileField(
    "检查点",
    "checkpoint",
    config.checkpoint ?? "",
    modelFileOptions("comfyui", "checkpoints", true),
    "checkpoints 下的加载器名称，例如 ponyDiffusionV6XL.safetensors",
  );
  const defaultInpaint = config.inpaint
    ?? (config.checkpoint !== undefined ? "checkpoint-inpaint.json" : "component-inpaint.json");
  const inpaint = fileField(
    "局部重绘工作流",
    "inpaint",
    defaultInpaint,
    workflowOptions(["蒙版"]).length > 0 ? workflowOptions(["蒙版"]) : workflowItems.map((item) => ({ value: item.name, label: item.name })),
    "可选；检查点默认使用通用蒙版工作流，组件默认使用通用组件蒙版工作流",
  );
  const recommendedTextWorkflow = textWorkflowOptions.find(
    (option) => option.value === componentTextWorkflow(source?.templateLatentType),
  )?.value;
  const defaultTextToImage = config.textToImage
    ?? recommendedTextWorkflow
    ?? (textWorkflowOptions.some((option) => option.value === "component-latent-text-to-image.json")
      ? "component-latent-text-to-image.json"
      : textWorkflowOptions.find((option) => option.value.endsWith("-text-to-image.json"))?.value)
    ?? "";
  const defaultReferenceEdit = config.referenceEdit
    ?? (config.checkpoint !== undefined ? "" : "component-image-to-image.json");
  const components = create("div", "custom-channel-grid");
  components.append(
    fileField("扩散模型（UNet）", "comfyUnet", config.unet ?? "", modelFileOptions("comfyui", "diffusion_models", true), "diffusion_models 下的加载器名称"),
    fileField("文本编码器（CLIP）", "comfyClip", config.clip ?? "", modelFileOptions("comfyui", "text_encoders", true), "text_encoders 下的加载器名称"),
    textField("CLIP 类型", "comfyClipType", config.clipType ?? "", "例如 lumina2、flux2、moss_image"),
    fileField("VAE", "comfyVae", config.vae ?? "", modelFileOptions("comfyui", "vae", true), "vae 下的加载器名称"),
    fileField("文生图工作流（API JSON）", "textToImage", defaultTextToImage, textWorkflowOptions, "通用组件工作流会自动填入；也可以导入 ComfyUI 导出的 API 格式 JSON"),
    fileField("参考图工作流", "referenceEdit", defaultReferenceEdit, referenceWorkflowOptions, "可选；通用组件图生图工作流会直接使用"),
  );
  const workflowHint = componentWorkflows.length === 0
    ? (() => {
      const box = create("div", "comfy-attach-warning");
      box.append(create(
        "p",
        "hint",
        "没有识别到包含 UNet、CLIP、VAE 绑定的 API 工作流。请在 ComfyUI 中打开目标模板，使用「导出（API）」保存 JSON，再到「工作流」页面导入；普通界面格式 JSON 不能用于运行。菜单没有「导出（API）」时，先在 ComfyUI 设置中启用开发者模式选项。",
      ));
      box.append(makeButton("打开工作流页面", "ghost tiny", () => {
        closeModelEditor();
        closeSettings();
        setView("workflows");
      }));
      return box;
    })()
    : create("p", "hint", "工作流只接受 ComfyUI 导出的 API 格式 JSON；这里列出包含 UNet、CLIP、VAE 绑定的工作流。");
  comfy.append(checkpoints, inpaint, components, workflowHint);
  const allWorkflowOptions = workflowItems.map((item) => ({ value: item.name, label: item.name }));
  const workflowOnlyFields = create("div", "custom-channel-grid");
  workflowOnlyFields.append(
    fileField(
      "API 工作流",
      "workflowOnlyText",
      config.textToImage ?? "",
      allWorkflowOptions,
      "选择完整的 ComfyUI API 工作流；工作流内的模型加载器保持原样",
    ),
    fileField(
      "参考图工作流",
      "workflowOnlyReference",
      config.referenceEdit ?? "",
      allWorkflowOptions,
      "可选",
    ),
    fileField(
      "局部重绘工作流",
      "workflowOnlyInpaint",
      config.inpaint ?? "",
      allWorkflowOptions,
      "可选",
    ),
  );
  const workflowOnlyNote = create(
    "p",
    "hint",
    workflowItems.length === 0
      ? "还没有可用的 API 工作流。先在「工作流」页面导入 ComfyUI 导出的 API 格式 JSON。"
      : "工作流模式不会改写加载器节点；Nunchaku 在 NVIDIA 上使用官方插件与匹配 wheel，在 AMD 上使用 ComfyUI-nunchaku-rocm 与 nunchaku-rocm。",
  );
  workflowOnlyFields.append(workflowOnlyNote);
  if (workflowItems.length === 0) {
    workflowOnlyFields.append(makeButton("打开工作流页面", "ghost tiny", () => {
      closeModelEditor();
      closeSettings();
      setView("workflows");
    }));
  }
  comfy.append(workflowOnlyFields, buildNunchakuInstallCard());
  const clipInput = components.querySelector("input[name=comfyClip]");
  const vaeInput = components.querySelector("input[name=comfyVae]");
  const renderCompanionDownloads = (group) => {
    companionActions.replaceChildren();
    const missing = [
      ["文本编码器", group.clip],
      ["VAE", group.vae],
    ].filter(([, item]) => item !== null && item !== undefined && item.installed !== true);
    if (missing.length === 0) {
      return;
    }
    if (!isAdmin()) {
      companionActions.append(create("span", "hint", "缺失组件需要管理员下载。"));
      return;
    }
    for (const [role, item] of missing) {
      if (typeof item.sourceId !== "string" || item.sourceId === "") {
        continue;
      }
      const button = makeButton(`下载${role}`, "ghost tiny", async () => {
        button.disabled = true;
        button.textContent = "正在加入下载…";
        try {
          await postJson("/api/models/install", { id: item.sourceId, root: "comfyui" });
          button.textContent = "已加入下载";
          setStatus("组件下载已加入下载管理器", item.name);
          showToast("组件下载已加入下载管理器", { detail: item.name, kind: "success" });
        } catch (error) {
          button.disabled = false;
          button.textContent = `下载${role}`;
          setStatus("组件下载失败", error.message);
          showToast("组件下载失败", { detail: error.message, kind: "error" });
        }
      });
      button.title = item.name;
      companionActions.append(button);
    }
  };
  const applyTemplate = (title) => {
    const group = companionGroups.find((item) => item.title === title) ?? companionGroups[0] ?? null;
    if (group === null) {
      matchStatus.textContent = "";
      companionActions.replaceChildren();
      return;
    }
    renderCompanionDownloads(group);
    if (clipInput !== null) {
      clipInput.value = group.clip?.loader ?? "";
    }
    if (vaeInput !== null) {
      vaeInput.value = group.vae?.loader ?? "";
    }
    const clipTypeInput = form.elements.comfyClipType;
    if (clipTypeInput !== undefined && typeof group.defaults?.clipType === "string") {
      clipTypeInput.value = group.defaults.clipType;
    }
    const workflowInput = form.elements.textToImage;
    const templateWorkflow = typeof group.textWorkflow === "string" && group.textWorkflow !== ""
      ? group.textWorkflow
      : componentTextWorkflow(group.defaults?.latentType);
    if (
      workflowInput !== undefined
      && templateWorkflow !== ""
      && textWorkflowOptions.some((option) => option.value === templateWorkflow)
    ) {
      workflowInput.value = templateWorkflow;
    }
    for (const [key, inputName] of [
      ["steps", "steps"],
      ["cfgScale", "cfgScale"],
      ["width", "width"],
      ["height", "height"],
      ["sizeMultiple", "sizeMultiple"],
    ]) {
      const input = form.elements[inputName];
      if (input !== undefined && Number.isFinite(group.defaults?.[key])) {
        input.value = String(group.defaults[key]);
      }
    }
    const clipState = group.clip === null ? "无 CLIP" : group.clip.installed ? "CLIP 已下载" : "CLIP 缺失";
    const vaeState = group.vae === null ? "无 VAE" : group.vae.installed ? "VAE 已下载" : "VAE 缺失";
    const templateDefaults = [
      Number.isFinite(group.defaults?.steps) ? `${group.defaults.steps} 步` : "",
      Number.isFinite(group.defaults?.cfgScale) ? `CFG ${group.defaults.cfgScale}` : "",
      Number.isFinite(group.defaults?.width) && Number.isFinite(group.defaults?.height)
        ? `${group.defaults.width}×${group.defaults.height}`
        : "",
    ].filter((value) => value !== "").join(" · ");
    const downloadable = [group.clip, group.vae].some((item) =>
      item !== null && item !== undefined && item.installed !== true && typeof item.sourceId === "string");
    const missingHint = downloadable
      ? "缺失的组件可以直接在下方加入下载。"
      : "请先在 ComfyUI 模型库下载缺失组件。";
    matchStatus.textContent = `已按「${group.title}」匹配组件：${clipState} · ${vaeState}。${templateDefaults === "" ? "" : `模板默认 ${templateDefaults}。`}${group.ready ? "组件文件已齐全。" : missingHint}`;
  };
  if (templateSelect !== null) {
    templateSelect.querySelector("select").addEventListener("change", (event) => {
      applyTemplate(event.currentTarget.value);
    });
  }
  if (companionGroups.length > 0) {
    applyTemplate(templateSelect?.querySelector("select").value ?? companionGroups[0].title);
  }
  const syncMode = () => {
    const value = mode.querySelector("select").value;
    const checkpoint = value === "checkpoint";
    const workflow = value === "workflow";
    checkpoints.hidden = !checkpoint;
    inpaint.hidden = workflow;
    matchSection.hidden = checkpoint || workflow;
    components.hidden = checkpoint || workflow;
    workflowHint.hidden = checkpoint || workflow;
    workflowOnlyFields.hidden = !workflow;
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
      } else if (accessMode === "checkpoint") {
        body.checkpoint = form.elements.checkpoint.value;
        body.inpaint = form.elements.inpaint.value;
      } else {
        body.unet = form.elements.comfyUnet.value;
        body.clip = form.elements.comfyClip.value;
        body.vae = form.elements.comfyVae.value;
        body.clipType = form.elements.comfyClipType.value.trim();
        body.textToImage = form.elements.textToImage.value;
        body.referenceEdit = form.elements.referenceEdit.value;
        body.inpaint = form.elements.inpaint.value;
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
      modelState.customEditing = null;
      modelState.customDraft = null;
      closeModelEditor();
      await reloadAfterCustomChange(saved.id);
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

function buildQuickCheckpoints() {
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

export async function openCustomEditor(presetId = null, draft = null) {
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
  const title = editing !== null
    ? "编辑模型"
    : draft !== null
      ? (componentDraft ? "配置 ComfyUI 运行方式" : "从模型文件接入")
      : "新建模型";
  const hint = editing !== null
    ? editing.label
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
