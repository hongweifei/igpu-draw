// 自定义模型的 ComfyUI 通道配置：接入方式、检查点/组件/工作流字段、内联工作流创建编辑与加速扩展选项。

import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { setView } from "../../core/views.js";
import { closeSettings } from "../../settings/index.js";
import { openWorkflowEditor } from "../../workflows/editor.js";
import {
  customCheckbox,
  customSelect,
  fileField,
  modelFileOptions,
  textField,
} from "../form.js";
import { closeModelEditor, componentTextWorkflow } from "../shared.js";
import { modelState } from "../state.js";
import { refreshCustomWorkflows } from "./data.js";

export function buildComfyFields(form, source, config, { componentMode, workflowMode }) {
  const comfy = create("fieldset", "custom-channel");
  comfy.append(create("legend", "", "ComfyUI"));
  const companionGroups = Array.isArray(source?.companions?.groups) ? source.companions.groups : [];
  let currentWorkflowItems = (modelState.customView?.workflowItems ?? []).filter((item) => item.valid === true);

  const initialMode = config.workflowOnly === true
    ? "workflow"
    : config.checkpoint !== undefined || source?.channel !== "comfyui" ? "checkpoint" : "components";
  const mode = customSelect("接入方式", "comfyMode", initialMode, [
    ["checkpoint", "检查点 · 使用工作流"],
    ["components", "组件 · UNet / CLIP / VAE + 工作流"],
    ["workflow", "工作流 · 直接运行完整 API 工作流"],
  ]);
  if (componentMode || workflowMode) {
    mode.hidden = true;
  }
  const modeSelect = mode.querySelector("select");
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

  const isCheckpointInitial = config.checkpoint !== undefined || source?.channel !== "comfyui";
  const preferredComponentText = componentTextWorkflow(source?.templateLatentType);
  const componentTextDefault = preferredComponentText !== ""
    && currentWorkflowItems.some((item) => item.name === preferredComponentText)
    ? preferredComponentText
    : "component-latent-text-to-image.json";
  const defaultTextToImage = config.textToImage
    ?? (isCheckpointInitial ? "checkpoint-text-to-image.json" : componentTextDefault);
  const defaultReferenceEdit = config.referenceEdit
    ?? (isCheckpointInitial ? "checkpoint-image-to-image.json" : "component-image-to-image.json");
  const defaultInpaint = config.inpaint
    ?? (isCheckpointInitial ? "checkpoint-inpaint.json" : "component-inpaint.json");

  const checkpoints = fileField(
    "检查点",
    "checkpoint",
    config.checkpoint ?? "",
    modelFileOptions("comfyui", "checkpoints", true),
    "checkpoints 下的加载器名称，例如 ponyDiffusionV6XL.safetensors",
  );

  const workflowFieldRefs = [];
  const workflowFieldObjects = new Map();

  function workflowOptionLabel(item) {
    const title = item.metadata?.title;
    return typeof title === "string" && title !== "" && title !== item.name
      ? `${item.name} — ${title}`
      : item.name;
  }

  function workflowOptionsForMode(modeValue) {
    const score = (item) => {
      const bindings = item.bindings?.bindings ?? [];
      if (modeValue === "components") {
        return ["UNet", "CLIP", "VAE"].every((binding) => bindings.includes(binding))
          ? 0
          : bindings.includes("检查点")
            ? 2
            : 1;
      }
      if (modeValue === "checkpoint") {
        return bindings.includes("检查点") ? 0 : 1;
      }
      return 0;
    };
    return currentWorkflowItems
      .map((item, index) => ({ item, index, score: score(item) }))
      .sort((left, right) => left.score - right.score || left.index - right.index)
      .map(({ item }) => ({ value: item.name, label: workflowOptionLabel(item) }));
  }

  function defaultsForMode(modeValue) {
    if (modeValue === "checkpoint") {
      return {
        textToImage: "checkpoint-text-to-image.json",
        referenceEdit: "checkpoint-image-to-image.json",
        inpaint: "checkpoint-inpaint.json",
      };
    }
    if (modeValue === "components") {
      const componentText = preferredComponentText !== ""
        && currentWorkflowItems.some((item) => item.name === preferredComponentText)
        ? preferredComponentText
        : "component-latent-text-to-image.json";
      return {
        textToImage: componentText,
        referenceEdit: "component-image-to-image.json",
        inpaint: "component-inpaint.json",
      };
    }
    return { textToImage: "", referenceEdit: "", inpaint: "" };
  }

  function scaffoldForField(fieldName) {
    const modeValue = modeSelect.value;
    const lower = String(fieldName ?? "").toLowerCase();
    const component = modeValue !== "checkpoint";
    if (lower.includes("inpaint")) {
      return component ? "component-inpaint" : "checkpoint-inpaint";
    }
    if (lower.includes("reference")) {
      return component ? "component-image-to-image" : "checkpoint-image-to-image";
    }
    return component ? "component-latent-text-to-image" : "checkpoint-text-to-image";
  }

  function createWorkflowField({ label, name, value, placeholder = "", hint = "" }) {
    const id = `custom-workflow-${++modelState.customFieldSeq}`;
    const wrapper = create("div", "field workflow-field");
    const labelNode = create("label", "field-label", label);
    labelNode.htmlFor = id;
    const input = create("input");
    input.type = "text";
    input.id = id;
    input.name = name;
    input.value = value ?? "";
    input.placeholder = placeholder;
    input.setAttribute("list", `${id}-list`);
    const list = create("datalist");
    list.id = `${id}-list`;
    const hintNode = create("span", "hint workflow-field-hint", hint);
    const actions = create("div", "workflow-field-actions");
    const createButton = makeButton("新建工作流", "ghost tiny", () => {
      void createNewWorkflowForField(ref);
    });
    const editButton = makeButton("编辑当前工作流", "ghost tiny", () => {
      void editCurrentWorkflowForField(ref);
    });
    actions.append(createButton, editButton);
    wrapper.append(labelNode, input, list, hintNode, actions);
    const ref = {
      name,
      wrapper,
      input,
      list,
      hintNode,
      defaultHint: hint,
      createButton,
      editButton,
      setOptions(options) {
        list.replaceChildren();
        for (const option of options) {
          const node = create("option");
          node.value = option.value;
          node.label = option.label;
          list.append(node);
        }
      },
    };
    input.addEventListener("change", () => {
      updateWorkflowFieldHint(ref);
    });
    workflowFieldRefs.push(ref);
    workflowFieldObjects.set(name, ref);
    return ref;
  }

  function updateWorkflowFieldHint(ref) {
    const selected = ref.input.value.trim();
    const item = currentWorkflowItems.find((candidate) => candidate.name === selected);
    if (item === undefined) {
      ref.hintNode.textContent = ref.defaultHint;
      return;
    }
    const parts = [];
    if (item.source === "builtin") {
      parts.push("内置工作流（编辑时会复制为我的工作流）");
    }
    const title = item.metadata?.title;
    if (typeof title === "string" && title !== "" && title !== item.name) {
      parts.push(`标题：${title}`);
    }
    const bindings = item.bindings?.bindings ?? [];
    if (bindings.length > 0) {
      parts.push(`绑定：${bindings.join(" · ")}`);
    }
    ref.hintNode.textContent = parts.length > 0
      ? `${ref.defaultHint ? `${ref.defaultHint}；` : ""}${parts.join("；")}`
      : ref.defaultHint;
  }

  function refreshWorkflowFieldOptions() {
    const options = workflowOptionsForMode(modeSelect.value);
    for (const ref of workflowFieldRefs) {
      ref.setOptions(options);
      updateWorkflowFieldHint(ref);
    }
    renderWorkflowHint();
    updateWorkflowOnlyNote();
  }

  async function refreshAfterWorkflowSave() {
    try {
      await refreshCustomWorkflows();
    } catch {
      // 刷新失败时保留当前列表，编辑器的保存结果已经写入服务端。
    }
    currentWorkflowItems = (modelState.customView?.workflowItems ?? []).filter((item) => item.valid === true);
    refreshWorkflowFieldOptions();
  }

  async function createNewWorkflowForField(targetRef, scaffoldOverride = null) {
    const scaffoldId = scaffoldOverride ?? scaffoldForField(targetRef?.name);
    try {
      const saved = await openWorkflowEditor({
        mode: "create",
        scaffoldId,
        admin: isAdmin(),
      });
      if (saved === null || saved === undefined) {
        return;
      }
      await refreshAfterWorkflowSave();
      if (targetRef !== null && targetRef !== undefined) {
        targetRef.input.value = saved.name;
        updateWorkflowFieldHint(targetRef);
        targetRef.input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      setStatus("已创建工作流并选中", saved.name);
      showToast("已创建工作流", { detail: `${saved.metadata?.title ?? saved.name}（${saved.name}）`, kind: "success" });
    } catch (error) {
      setStatus("无法创建工作流", error.message);
      showToast("无法创建工作流", { detail: error.message, kind: "error" });
    }
  }

  async function editCurrentWorkflowForField(targetRef) {
    const name = targetRef.input.value.trim();
    if (name === "") {
      setStatus("请先在输入框选择工作流，或点击「新建工作流」", targetRef.name);
      targetRef.input.focus();
      return;
    }
    const item = currentWorkflowItems.find((candidate) => candidate.name === name);
    if (item === undefined) {
      setStatus("当前工作流不存在，请从列表选择或新建", name);
      targetRef.input.focus();
      return;
    }
    const wasBuiltin = item.source === "builtin";
    try {
      const saved = await openWorkflowEditor({
        mode: "edit",
        name,
        admin: isAdmin(),
      });
      if (saved === null || saved === undefined) {
        return;
      }
      await refreshAfterWorkflowSave();
      targetRef.input.value = saved.name;
      updateWorkflowFieldHint(targetRef);
      targetRef.input.dispatchEvent(new Event("change", { bubbles: true }));
      if (wasBuiltin && saved.name !== name) {
        setStatus("已复制内置工作流并选中", saved.name);
        showToast("内置工作流已复制为我的工作流", { detail: saved.name, kind: "success" });
      } else {
        setStatus("工作流已更新", saved.name);
      }
    } catch (error) {
      setStatus("无法编辑工作流", error.message);
      showToast("无法编辑工作流", { detail: error.message, kind: "error" });
    }
  }

  const textToImageRef = createWorkflowField({
    label: "文生图工作流（API JSON）",
    name: "textToImage",
    value: defaultTextToImage,
    placeholder: "选择或新建 API 工作流",
    hint: "通用工作流会自动填入；也可以选择任意自定义 API 工作流",
  });
  const referenceEditRef = createWorkflowField({
    label: "参考图工作流（可选）",
    name: "referenceEdit",
    value: defaultReferenceEdit,
    placeholder: "选择参考图编辑工作流",
    hint: "用于图生图 / 参考图编辑；留空时使用默认通用工作流",
  });
  const inpaintRef = createWorkflowField({
    label: "局部重绘工作流（可选）",
    name: "inpaint",
    value: defaultInpaint,
    placeholder: "选择蒙版局部重绘工作流",
    hint: "用于局部重绘；检查点默认使用通用蒙版工作流",
  });

  const components = create("div", "custom-channel-grid");
  components.append(
    fileField("扩散模型（UNet）", "comfyUnet", config.unet ?? "", modelFileOptions("comfyui", "diffusion_models", true), "diffusion_models 下的加载器名称"),
    fileField("文本编码器（CLIP）", "comfyClip", config.clip ?? "", modelFileOptions("comfyui", "text_encoders", true), "text_encoders 下的加载器名称"),
    fileField("第二文本编码器（CLIP 2）", "comfyClip2", config.clip2 ?? "", modelFileOptions("comfyui", "text_encoders", true), "FLUX.1 等双文本编码器模型填写；单 CLIP 模型留空"),
    textField("CLIP 类型", "comfyClipType", config.clipType ?? "", "例如 lumina2、flux2、moss_image"),
    fileField("VAE", "comfyVae", config.vae ?? "", modelFileOptions("comfyui", "vae", true), "vae 下的加载器名称"),
  );

  const workflowGrid = create("div", "custom-channel-grid workflow-selector-grid");
  workflowGrid.append(textToImageRef.wrapper, referenceEditRef.wrapper, inpaintRef.wrapper);

  const workflowHint = create("div", "workflow-selector-hint");
  const workflowHintCopy = create("div", "workflow-selector-hint-copy");
  const workflowHintActions = create("div", "workflow-field-actions");
  workflowHint.append(workflowHintCopy, workflowHintActions);

  function componentWorkflowCount() {
    return currentWorkflowItems.filter((item) =>
      ["UNet", "CLIP", "VAE"].every((binding) => (item.bindings?.bindings ?? []).includes(binding))).length;
  }

  function renderWorkflowHint() {
    if (workflowHintCopy === null || workflowHintActions === null) {
      return;
    }
    workflowHintCopy.replaceChildren();
    workflowHintActions.replaceChildren();
    const modeValue = modeSelect.value;
    if (modeValue === "workflow") {
      return;
    }
    const checkpoint = modeValue === "checkpoint";
    if (currentWorkflowItems.length === 0) {
      workflowHint.classList.add("warn");
      workflowHintCopy.append(create(
        "p",
        "hint",
        "还没有可用的 API 工作流。可以从通用模板新建一个工作流（检查点 / 组件均可），或打开工作流页面导入 ComfyUI 导出的 API JSON。普通界面格式 JSON 不能用于运行。",
      ));
      workflowHintActions.append(makeButton(
        "从通用模板新建工作流",
        "ghost tiny",
        () => void createNewWorkflowForField(textToImageRef, scaffoldForField("textToImage")),
      ));
      workflowHintActions.append(makeButton("打开工作流页面", "ghost tiny", () => {
        closeModelEditor();
        closeSettings();
        setView("workflows");
      }));
      return;
    }
    if (!checkpoint && componentWorkflowCount() === 0) {
      workflowHint.classList.add("warn");
      workflowHintCopy.append(create(
        "p",
        "hint",
        "没有识别到包含 UNet、CLIP、VAE 绑定的 API 工作流。可以从通用组件模板新建一个工作流，绑定任意模型文件后使用；也可以直接选择现有的自定义工作流。",
      ));
      workflowHintActions.append(makeButton(
        "从通用组件模板新建",
        "ghost tiny",
        () => void createNewWorkflowForField(textToImageRef, "component-latent-text-to-image"),
      ));
      workflowHintActions.append(makeButton("打开工作流页面", "ghost tiny", () => {
        closeModelEditor();
        closeSettings();
        setView("workflows");
      }));
      return;
    }
    workflowHint.classList.remove("warn");
    workflowHintCopy.append(create(
      "p",
      "hint",
      checkpoint
        ? "检查点模式会把检查点与参数写入所选工作流；可以选用通用检查点工作流，也可以用「新建工作流」或「编辑当前工作流」创建任意 API 工作流。"
        : "工作流只接受 ComfyUI 导出的 API 格式 JSON；列表包含所有可用工作流（包括我的工作流），推荐使用包含 UNet、CLIP、VAE 绑定的通用组件工作流。",
    ));
    if (checkpoint) {
      workflowHintActions.append(makeButton(
        "从通用检查点模板新建",
        "ghost tiny",
        () => void createNewWorkflowForField(textToImageRef, "checkpoint-text-to-image"),
      ));
    }
  }

  const workflowOnlyFields = create("div", "custom-channel-grid workflow-selector-grid");
  const workflowOnlyTextRef = createWorkflowField({
    label: "API 工作流",
    name: "workflowOnlyText",
    value: config.workflowOnly === true ? (config.textToImage ?? "") : "",
    placeholder: "选择完整的 ComfyUI API 工作流",
    hint: "工作流内的模型加载器保持原样；适合 Nunchaku 等使用专用加载节点的流程",
  });
  const workflowOnlyReferenceRef = createWorkflowField({
    label: "参考图工作流（可选）",
    name: "workflowOnlyReference",
    value: config.workflowOnly === true ? (config.referenceEdit ?? "") : "",
    placeholder: "可选",
    hint: "留空时参考图模式使用 API 工作流",
  });
  const workflowOnlyInpaintRef = createWorkflowField({
    label: "局部重绘工作流（可选）",
    name: "workflowOnlyInpaint",
    value: config.workflowOnly === true ? (config.inpaint ?? "") : "",
    placeholder: "可选",
    hint: "留空时蒙版模式使用 API 工作流",
  });
  workflowOnlyFields.append(workflowOnlyTextRef.wrapper, workflowOnlyReferenceRef.wrapper, workflowOnlyInpaintRef.wrapper);
  const workflowOnlyNote = create(
    "p",
    "hint",
    "工作流模式不会改写加载器节点；Nunchaku 在 NVIDIA 上使用官方插件与匹配 wheel，在 AMD 上使用 ComfyUI-nunchaku-rocm 与 nunchaku-rocm。",
  );
  workflowOnlyFields.append(workflowOnlyNote);

  function updateWorkflowOnlyNote() {
    if (workflowOnlyNote === null) {
      return;
    }
    workflowOnlyNote.textContent = currentWorkflowItems.length === 0
      ? "还没有可用的 API 工作流。点击上方输入框旁的「新建工作流」从通用模板创建，或打开工作流页面导入 ComfyUI 导出的 API JSON。"
      : "工作流模式不会改写加载器节点；Nunchaku 在 NVIDIA 上使用官方插件与匹配 wheel，在 AMD 上使用 ComfyUI-nunchaku-rocm 与 nunchaku-rocm。";
  }

  comfy.append(checkpoints, components, workflowGrid, workflowHint, workflowOnlyFields);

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
    const accessMode = modeSelect.value;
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
      && currentWorkflowItems.some((item) => item.name === templateWorkflow)
    ) {
      workflowInput.value = templateWorkflow;
      updateWorkflowFieldHint(textToImageRef);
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

  let previousMode = modeSelect.value;
  const syncMode = (applyDefaults = false) => {
    const value = modeSelect.value;
    const checkpoint = value === "checkpoint";
    const workflow = value === "workflow";
    checkpoints.hidden = !checkpoint;
    components.hidden = checkpoint || workflow;
    workflowGrid.hidden = workflow;
    matchSection.hidden = checkpoint || workflow;
    workflowHint.hidden = workflow;
    workflowOnlyFields.hidden = !workflow;
    if (applyDefaults) {
      const previousDefaults = defaultsForMode(previousMode);
      const nextDefaults = defaultsForMode(value);
      for (const [key, ref] of [
        ["textToImage", textToImageRef],
        ["referenceEdit", referenceEditRef],
        ["inpaint", inpaintRef],
      ]) {
        const currentValue = ref.input.value.trim();
        if (currentValue === "" || currentValue === previousDefaults[key]) {
          ref.input.value = nextDefaults[key] ?? "";
          updateWorkflowFieldHint(ref);
        }
      }
      previousMode = value;
    }
    refreshWorkflowFieldOptions();
    syncAccelerator();
  };
  modeSelect.addEventListener("change", () => {
    syncMode(true);
  });
  refreshWorkflowFieldOptions();
  syncMode(false);
  syncAccelerator();
  return comfy;
}
