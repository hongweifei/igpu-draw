// 自定义模型的 ComfyUI 通道配置：接入方式、检查点/组件/工作流字段与加速扩展选项。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { setView } from "../../core/views.js";
import { closeSettings } from "../../settings/index.js";
import {
  customCheckbox,
  customSelect,
  fileField,
  modelFileOptions,
  textField,
} from "../form.js";
import { closeModelEditor, componentTextWorkflow } from "../shared.js";
import { modelState } from "../state.js";

export function buildComfyFields(form, source, config, { componentMode, workflowMode }) {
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
    fileField("第二文本编码器（CLIP 2）", "comfyClip2", config.clip2 ?? "", modelFileOptions("comfyui", "text_encoders", true), "FLUX.1 等双文本编码器模型填写；单 CLIP 模型留空"),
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
  comfy.append(workflowOnlyFields);
  const ACCELERATOR_TYPES = {
    tensorrt: [
      ["sdxl_base", "SDXL Base"],
      ["sdxl_refiner", "SDXL Refiner"],
      ["sd1.x", "SD 1.x"],
      ["sd2.x-768v", "SD 2.x 768 v-prediction"],
      ["sd3", "SD3"],
      ["auraflow", "AuraFlow"],
      ["flux_dev", "FLUX.1 Dev"],
      ["flux_schnell", "FLUX.1 Schnell"],
      ["svd", "Stable Video Diffusion"],
    ],
    migraphx: [
      ["sdxl_base", "SDXL Base"],
      ["sdxl_refiner", "SDXL Refiner"],
      ["sd1.x", "SD 1.x"],
      ["sd2.x-768v", "SD 2.x 768 v-prediction"],
      ["sd3.x", "SD3 / SD3.5"],
    ],
  };
  const acceleratorSection = create("div", "custom-channel-grid");
  const acceleratorField = customSelect("加速扩展", "accelerator", config.accelerator ?? "", [
    ["", "不启用扩展加速"],
    ["tensorrt", "TensorRT（检查点；需先构建引擎）"],
    ["migraphx", "MIGraphX（检查点；AMD ROCm）"],
    ["rocm-ninodes", "ROCm Ninodes（AMD ROCm）"],
  ]);
  const acceleratorTypeField = customSelect("加速模型类型", "acceleratorModelType", config.acceleratorModelType ?? "", []);
  const acceleratorContextField = customCheckbox("使用 T5 上下文（SD3.x）", "acceleratorContext", config.acceleratorContext === true);
  acceleratorSection.append(acceleratorField, acceleratorTypeField, acceleratorContextField);
  const acceleratorHint = create(
    "p",
    "hint",
    "TensorRT 需要先在 ComfyUI 模型库的加速扩展中为检查点构建引擎；MIGraphX 与 ROCm Ninodes 需要对应扩展已安装。TensorRT 加速模型暂不支持 LoRA。",
  );
  acceleratorSection.append(acceleratorHint);
  comfy.append(acceleratorSection);
  const acceleratorSelect = acceleratorField.querySelector("select");
  const acceleratorTypeSelect = acceleratorTypeField.querySelector("select");
  const syncAccelerator = () => {
    const accessMode = mode.querySelector("select").value;
    acceleratorSection.hidden = accessMode === "workflow";
    if (accessMode === "workflow") {
      return;
    }
    for (const option of acceleratorSelect.options) {
      const needsCheckpoint = option.value === "tensorrt" || option.value === "migraphx";
      option.disabled = needsCheckpoint && accessMode !== "checkpoint";
    }
    if ((acceleratorSelect.value === "tensorrt" || acceleratorSelect.value === "migraphx") && accessMode !== "checkpoint") {
      acceleratorSelect.value = "";
    }
    const selected = acceleratorSelect.value;
    const types = ACCELERATOR_TYPES[selected] ?? [];
    acceleratorTypeSelect.replaceChildren();
    for (const [value, label] of types) {
      const option = create("option", "", label);
      option.value = value;
      acceleratorTypeSelect.append(option);
    }
    acceleratorTypeField.hidden = types.length === 0;
    if (types.some(([value]) => value === config.acceleratorModelType)) {
      acceleratorTypeSelect.value = config.acceleratorModelType;
    } else if (types.length > 0) {
      acceleratorTypeSelect.value = types[0][0];
    }
    acceleratorContextField.hidden = selected !== "migraphx";
  };
  acceleratorSelect.addEventListener("change", syncAccelerator);
  const clipInput = components.querySelector("input[name=comfyClip]");
  const clip2Input = components.querySelector("input[name=comfyClip2]");
  const vaeInput = components.querySelector("input[name=comfyVae]");
  const renderCompanionDownloads = (group) => {
    companionActions.replaceChildren();
    const missing = [
      ["扩散模型", group.unet],
      ["文本编码器", group.clip],
      ["第二文本编码器", group.clip2],
      ["VAE", group.vae],
    ].filter(([, item]) => item !== null && item !== undefined && item.installed !== true);
    if (missing.length === 0) {
      return;
    }
    if (!isAdmin()) {
      companionActions.append(create("span", "hint", "缺失组件需要管理员在 ComfyUI 模型库下载。"));
      return;
    }
    let downloadable = 0;
    for (const [role, item] of missing) {
      if (typeof item.sourceId !== "string" || item.sourceId === "") {
        continue;
      }
      downloadable += 1;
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
    if (downloadable < missing.length) {
      const libraryButton = makeButton("打开 ComfyUI 模型库", "ghost tiny", () => {
        document.dispatchEvent(new CustomEvent("open-comfy-library"));
      });
      companionActions.append(libraryButton);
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
    if (clip2Input !== null) {
      clip2Input.value = group.clip2?.loader ?? "";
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
    const clipState = group.clip === null || group.clip === undefined
      ? "无 CLIP"
      : group.clip.installed ? "CLIP 已下载" : "CLIP 缺失";
    const clip2State = group.clip2 === null || group.clip2 === undefined
      ? ""
      : group.clip2.installed ? "CLIP 2 已下载" : "CLIP 2 缺失";
    const vaeState = group.vae === null || group.vae === undefined
      ? "无 VAE"
      : group.vae.installed ? "VAE 已下载" : "VAE 缺失";
    const templateDefaults = [
      Number.isFinite(group.defaults?.steps) ? `${group.defaults.steps} 步` : "",
      Number.isFinite(group.defaults?.cfgScale) ? `CFG ${group.defaults.cfgScale}` : "",
      Number.isFinite(group.defaults?.width) && Number.isFinite(group.defaults?.height)
        ? `${group.defaults.width}×${group.defaults.height}`
        : "",
    ].filter((value) => value !== "").join(" · ");
    const downloadable = [group.unet, group.clip, group.clip2, group.vae].some((item) =>
      item !== null && item !== undefined && item.installed !== true && typeof item.sourceId === "string");
    const missingHint = downloadable
      ? "缺失的组件可以直接在下方加入下载。"
      : "请先在 ComfyUI 模型库下载缺失组件。";
    const componentStates = [clipState, clip2State, vaeState].filter((value) => value !== "").join(" · ");
    matchStatus.textContent = `已按「${group.title}」匹配组件：${componentStates}。${templateDefaults === "" ? "" : `模板默认 ${templateDefaults}。`}${group.ready ? "组件文件已齐全。" : missingHint}`;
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
  mode.querySelector("select").addEventListener("change", () => {
    syncMode();
    syncAccelerator();
  });
  syncMode();
  syncAccelerator();
  return comfy;
}
