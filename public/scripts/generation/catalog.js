// 模型目录、通道能力与界面提示。
//
// 通道、参考图上限、蒙版与固定步数都由服务端目录给出，前端只做同一套判断：
// 通道接不住当前请求时说明原因并禁用生成，不存在悄悄换通道的做法。

import { getJson } from "../core/api.js";
import { el, setService, setStatus, showNotice } from "../core/dom.js";
import { writeSettings } from "../core/settings.js";
import { loadLoras, renderLoras } from "../loras/index.js";
import { MODES, availablePresets, currentPreset, state } from "../core/store.js";
import { makeOption } from "../core/ui.js";
import { channelSupportsPreview } from "./preview.js";
import { applyModelProfile } from "../models/profiles.js";

// 本次请求在通道上的特征。
function requestFeatures() {
  const mask = state.mode === "inpaint";
  const edits = state.mode === "edits";
  const references = state.mode === "generations" ? 0 : state.references.length;
  return { references, mask, edits };
}

// 当前模型生效的通道。
export function resolveChannel() {
  return currentPreset()?.channel ?? null;
}

export function channelLabel(channel) {
  return state.catalog.channels.find((item) => item.id === channel)?.label ?? channel;
}

function channelNote(channel) {
  return state.catalog.channels.find((item) => item.id === channel)?.note ?? "";
}

// 通道接不住本次请求的原因。
function channelRejection(preset, features) {
  if (preset === null) {
    return "当前没有可用的模型";
  }
  if (features.mask && preset.mask !== true) {
    return "不支持蒙版";
  }
  if (preset.requiresReference === true && features.references === 0) {
    return "需要一张参考图";
  }
  if (features.edits === true && features.references === 0) {
    return "图生图需要一张参考图";
  }
  if (features.references === 0) {
    return "";
  }
  if (features.references > preset.referenceLimit) {
    return `最多接收 ${preset.referenceLimit} 张参考图，本次有 ${features.references} 张`;
  }
  return "";
}

// VigenFlow 运行方式的权重需要先在引擎面板准备。
function weightRejection(preset) {
  if (preset !== null && preset.channel === "npu" && preset.weightsReady === false) {
    return "权重尚未准备，请先在引擎面板准备";
  }
  return "";
}

// 模型只接受固定步数时，填错就是白等一趟。
function stepRejection(preset) {
  if (preset === null || preset.stepsOptions === null || preset.stepsOptions === undefined) {
    return "";
  }
  const steps = Number(el.steps.value);
  if (preset.stepsOptions.includes(steps)) {
    return "";
  }
  return `只接受 ${preset.stepsOptions.join(" 或 ")} 步，当前是 ${steps} 步`;
}

// 动态分辨率通道只接受官方编译过的尺寸；固定尺寸通道不开放宽高输入。
function sizeRejection(preset) {
  if (preset === null) {
    return "";
  }
  const width = Number(el.width.value);
  const height = Number(el.height.value);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return "宽高需要是正整数";
  }
  const minimum = preset.minSize ?? 64;
  if (width < minimum || height < minimum) {
    return `最小尺寸为 ${minimum} × ${minimum}`;
  }
  const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
  if (width % multiple !== 0 || height % multiple !== 0) {
    return `宽高需要是 ${multiple} 的倍数`;
  }
  if (preset.fixedSize === true && (width !== preset.width || height !== preset.height)) {
    return `固定使用 ${preset.width} × ${preset.height}`;
  }
  if (preset.upscale === true && width !== height) {
    return "放大输出需要是正方形";
  }
  if (!Array.isArray(preset.sizes)) {
    return "";
  }
  const size = `${width}x${height}`;
  if (preset.sizes.includes(size)) {
    return "";
  }
  return preset.sizes.length === 1
    ? `固定为 ${preset.sizes[0]}`
    : `不接受 ${width} × ${height}，请从官方尺寸中选择`;
}

// 当前通道能接收几张参考图。
function referenceLimit() {
  const preset = currentPreset();
  return preset === null ? 0 : preset.referenceLimit;
}

export async function loadCatalog() {
  setStatus("正在读取模型目录", "");
  try {
    const payload = await getJson("/api/catalog");
    state.catalog = payload;
    setService(true, `后端就绪 · ${availablePresets().length} 个可用模型`);
    const changed = renderModelSelect();
    el.backendInfo.textContent = payload.backend?.modelDir ?? "";
    setStatus("就绪", `模型目录 ${payload.backend?.modelDir ?? ""}`);
    document.dispatchEvent(new CustomEvent("catalog-updated"));
    return changed;
  } catch (error) {
    state.catalog = { presets: [], channels: [], backend: {} };
    setService(false, "后端未就绪");
    renderModelSelect();
    setStatus("无法连接后端", error.message);
    document.dispatchEvent(new CustomEvent("catalog-updated"));
    return false;
  }
}

// 重绘模型下拉框；返回选中的模型是否发生变化。
function renderModelSelect() {
  const previous = state.presetId;
  const presets = availablePresets();
  el.modelSelect.innerHTML = "";
  if (presets.length === 0) {
    el.modelSelect.append(makeOption("", "没有可用的模型"));
    state.presetId = "";
    return previous !== state.presetId;
  }
  for (const preset of presets) {
    el.modelSelect.append(makeOption(preset.id, `${preset.label} · ${preset.note}`));
  }
  if (!presets.some((preset) => preset.id === state.presetId)) {
    state.presetId = presets[0].id;
  }
  el.modelSelect.value = state.presetId;
  return previous !== state.presetId;
}

export function selectModelPreset(id) {
  if (!availablePresets().some((preset) => preset.id === id)) {
    return false;
  }
  el.modelSelect.value = id;
  el.modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

// 顶栏显示当前模型生效的通道。
function renderChannelBadge() {
  const preset = currentPreset();
  el.channelBadge.textContent = preset === null ? "—" : preset.channelLabel;
  el.channelBadge.title = preset === null ? "" : channelNote(preset.channel);
}

// 启动时已经有目录和全局设置，只补当前模型的覆盖值。
export function applyCurrentModelProfile() {
  return applyModelProfile(currentPreset());
}

// 切换模型时把默认值带到参数面板。
export function applyPresetDefaults() {
  const preset = currentPreset();
  if (preset === null) {
    return;
  }
  if (preset.requiresReference === true) {
    state.mode = "edits";
  } else if ((preset.referenceLimit ?? 0) === 0 && state.mode !== "generations") {
    state.mode = "generations";
  } else if (state.mode === "inpaint" && preset.mask !== true) {
    state.mode = "generations";
  }
  el.width.value = preset.width;
  el.height.value = preset.height;
  el.width.step = String(preset.sizeMultiple);
  el.height.step = String(preset.sizeMultiple);
  el.steps.value = preset.steps;
  el.cfg.value = preset.cfgScale;
  if (preset.fixedBatch === true) {
    el.count.value = "1";
  }
  applyModelProfile(preset);
  renderChannelBadge();
}

// 说明本次请求能不能被当前通道承接。
function renderNotice() {
  const preset = currentPreset();
  if (preset === null) {
    showNotice("当前没有可用的模型，请确认模型目录中已放置权重文件。", "warn");
    return;
  }
  const weightReason = weightRejection(preset);
  if (weightReason !== "") {
    showNotice(`${preset.label} ${weightReason}。`, "warn");
    return;
  }
  const features = requestFeatures();
  const reason = channelRejection(preset, features);
  if (reason !== "") {
    showNotice(`${preset.label} 走 ${preset.channelLabel} 时${reason}。`, "warn");
    return;
  }
  const stepReason = stepRejection(preset);
  if (stepReason !== "") {
    showNotice(`${preset.label} ${stepReason}。`, "warn");
    return;
  }
  const sizeReason = sizeRejection(preset);
  if (sizeReason !== "") {
    showNotice(`${preset.label} ${sizeReason}。`, "warn");
    return;
  }
  const messages = [];
  if (state.loraChecking) {
    messages.push("正在确认当前模型支持的 LoRA。");
  }
  const size = Math.max(Number(el.width.value), Number(el.height.value));
  if (preset.maxSize !== null && size > preset.maxSize) {
    messages.push(`当前尺寸超出该通道的推荐范围，${preset.maxSize} 以内更快。`);
  }
  if (features.references > 0) {
    messages.push(`本次以 ${features.references} 张参考图参与生成。`);
    if (Number(preset.referenceTokenLimit) > 0) {
      messages.push("参考图会按模型预算自动缩放。");
    }
  }
  if (features.mask) {
    messages.push("局部重绘只使用第一张参考图。");
  }
  if (preset.upscale === true) {
    messages.push("输出为正方形，按最长边放大。");
  }
  if (preset.promptRequired === false) {
    messages.push("该模型不需要提示词。");
  }
  if (preset.channel === "online") {
    messages.push(preset.online?.output === "video" ? "在线视频生成可能需要较长时间。" : "由在线模型生成，参数由供应商接口决定。");
  }
  if (preset.channel === "ryzenai") {
    messages.push("Ryzen AI 按需运行，首次使用会下载官方量化模型。");
  }
  if (preset.fixedSize === true) {
    messages.push(`固定使用 ${preset.width} × ${preset.height}。`);
  }
  showNotice(messages.join(" "));
}

let sizePresetSignature = "";

function sizePresetOptions(preset) {
  if (preset === null) {
    return [];
  }
  if (Array.isArray(preset.sizeOptions) && preset.sizeOptions.length > 0) {
    return preset.sizeOptions;
  }
  if (Array.isArray(preset.sizes) && preset.sizes.length > 0) {
    return preset.sizes;
  }
  return [`${preset.width}x${preset.height}`];
}

// 按当前模型重建快捷尺寸；显式清单与推荐比例都由模型能力给出。
function renderSizePresets(preset) {
  const options = sizePresetOptions(preset);
  const signature = `${preset?.id ?? ""}:${options.join(",")}`;
  if (signature === sizePresetSignature) {
    return;
  }
  sizePresetSignature = signature;
  const chips = options.map((size) => {
    const [width, height] = size.split("x");
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.size = size;
    chip.title = `${width} × ${height}`;
    chip.textContent = width === height ? width : `${width}×${height}`;
    return chip;
  });
  el.sizePresets.replaceChildren(...chips);
}

// 高亮与当前宽高一致的快捷尺寸。
export function renderSizeChips() {
  const preset = currentPreset();
  renderSizePresets(preset);
  const current = `${el.width.value}x${el.height.value}`;
  for (const chip of el.sizePresets.querySelectorAll(".chip")) {
    const active = chip.dataset.size === current;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", String(active));
  }
}

// 按钮的可用状态随模式与通道能力变化。
export function syncControls() {
  const preset = currentPreset();
  const channel = resolveChannel();
  const blocked = preset === null
    || state.loraChecking
    || weightRejection(preset) !== ""
    || channelRejection(preset, requestFeatures()) !== ""
    || stepRejection(preset) !== ""
    || sizeRejection(preset) !== "";
  const canStop = state.busy && (state.jobKind === "generate" || state.jobKind === "load");
  const modeLabel = preset?.upscale === true ? "放大" : MODES[state.mode].label;
  el.generate.disabled = state.busy ? !canStop : blocked;
  el.generate.textContent = state.busy
    ? (state.jobKind === "load" ? "停止装载" : "停止生成")
    : `开始生成 · ${modeLabel}`;
  el.generate.classList.toggle("stop-mode", canStop);

  for (const button of el.modes.querySelectorAll(".mode-card")) {
    const active = button.dataset.mode === state.mode;
    const mode = button.dataset.mode;
    const needsReference = preset?.requiresReference === true && mode === "generations";
    const noReferenceInput = (preset?.referenceLimit ?? 0) === 0 && mode === "edits";
    const noMask = preset?.mask !== true && mode === "inpaint";
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.disabled = needsReference || noReferenceInput || noMask;
    button.title = needsReference
      ? "该模型需要一张参考图"
      : noReferenceInput
        ? "该模型不支持参考图"
        : noMask
          ? "该模型不支持局部重绘"
          : "";
  }

  el.creationMeta.textContent = preset === null
    ? ""
    : `${el.width.value}×${el.height.value} · ${el.steps.value} 步`;

  el.referenceSection.hidden = state.mode === "generations";
  const randomSeed = el.randomSeedMode.checked;
  el.seed.disabled = randomSeed;
  el.randomSeed.disabled = randomSeed;
  el.seed.title = randomSeed ? "每次生成自动选择随机种子" : "固定种子";
  el.loraTabCount.textContent = String(state.loras.length);
  el.loraTabCount.hidden = state.loras.length === 0;
  el.runSummary.textContent = preset === null
    ? "尚未选择模型"
    : `${el.width.value} × ${el.height.value} · ${el.steps.value} 步 · ${el.count.value} 张`;


  // 固定步数的模型给输入框列出合法值。
  const allowed = preset?.stepsOptions ?? null;
  el.stepOptions.innerHTML = "";
  if (allowed !== null) {
    for (const value of allowed) {
      el.stepOptions.append(makeOption(String(value), String(value)));
    }
    el.steps.min = String(Math.min(...allowed));
    el.steps.max = String(Math.max(...allowed));
    el.steps.step = "1";
  } else {
    el.steps.min = "1";
    el.steps.max = "100";
  }

  const limit = referenceLimit();
  el.referenceCount.textContent = `${state.references.length} / ${limit === 0 ? "—" : limit}`;
  el.referenceHint.textContent =
    limit === 0
      ? `${preset?.channelLabel ?? "当前通道"} 不接收参考图。`
      : preset?.upscale === true
        ? "选择一张需要放大的图片，输出为正方形。"
        : state.references.length === 0
          ? "添加一张参考图作为图生图底图；第一张就是主图。"
          : `当前通道最多接收 ${limit} 张；点击缩略图设为主图，拖动可排序。`;
  const promptRequired = preset?.promptRequired !== false;
  el.prompt.disabled = !promptRequired;
  el.negativePrompt.disabled = !promptRequired;
  el.prompt.placeholder = promptRequired ? "英文提示词，可由 AI 帮画生成后继续修改" : "该模型不需要提示词";

  el.maskEdit.hidden = !(state.mode === "inpaint" && state.references.length > 0 && preset?.mask === true);
  el.referenceMatch.hidden = state.references.length === 0
    || preset?.upscale === true
    || preset?.fixedSize === true;
  el.clearReferences.hidden = state.references.length === 0;

  const fixedSize = preset?.fixedSize === true;
  const minSize = preset?.minSize ?? 64;
  el.width.min = String(minSize);
  el.height.min = String(minSize);
  el.width.disabled = fixedSize;
  el.height.disabled = fixedSize;
  el.swapSize.disabled = fixedSize;
  el.width.title = fixedSize
    ? `该模型固定为 ${preset.width} × ${preset.height}`
    : Array.isArray(preset?.sizes) && preset.sizes.length > 0
      ? `请从 ${preset.sizes.length} 种官方尺寸中选择`
      : `最小 ${minSize}，宽高为 ${preset?.sizeMultiple ?? 1} 的倍数${preset?.maxSize ? `，推荐不超过 ${preset.maxSize}` : ""}`;
  el.height.title = el.width.title;

  const samplerReady = channel === "sd-cpp" || channel === "thenoise";
  el.samplerSelect.disabled = !samplerReady || state.samplers.length === 0;
  el.schedulerSelect.disabled = channel !== "sd-cpp" || state.schedulers.length === 0;
  const online = channel === "online";
  if (online) {
    el.steps.value = "1";
    el.count.value = "1";
  }
  const noPrompt = preset?.promptRequired === false;
  el.steps.disabled = online || noPrompt;
  el.cfg.disabled = online || noPrompt;
  el.count.disabled = online || preset?.fixedBatch === true;
  el.count.title = preset?.fixedBatch === true ? "当前模型每次只生成一张图片" : "每次生成的图片数量";
  el.denoisingStrength.disabled = online;
  el.randomSeedMode.disabled = online;
  el.randomSeed.disabled = online || randomSeed;
  el.seed.disabled = online || randomSeed;
  const previewReady = channelSupportsPreview(channel);
  el.previewEnabled.disabled = !previewReady;
  el.previewEnabled.title = previewReady
    ? "生成时显示后端推送的中间帧"
    : "该通道只更新采样进度，不提供中间帧";

  // 超出该通道推荐尺寸或不在官方分辨率清单内的快捷尺寸按钮置灰。
  const maxSize = preset?.maxSize ?? null;
  const allowedSizes = preset?.sizes ?? null;
  for (const chip of el.sizePresets.querySelectorAll(".chip")) {
    const [width, height] = chip.dataset.size.split("x").map(Number);
    const tooBig = maxSize !== null && Math.max(width, height) > maxSize;
    const fixedMismatch = fixedSize && chip.dataset.size !== `${preset.width}x${preset.height}`;
    const unsupported = fixedMismatch || (Array.isArray(allowedSizes) && !allowedSizes.includes(chip.dataset.size));
    chip.disabled = tooBig || unsupported;
    chip.classList.toggle("over-limit", tooBig || unsupported);
  }
}

// NPU 通道在带参考图时改用编辑变体，LoRA 清单要跟着换。
function channelModelId() {
  const preset = currentPreset();
  if (preset === null || preset.npu === null || preset.npu === undefined) {
    return "";
  }
  if (state.references.length > 0) {
    return preset.npu.editModel ?? preset.npu.model ?? "";
  }
  return preset.npu.model ?? "";
}

let loraSyncTicket = 0;

// 通道或模型变化后同步提示、控件与 LoRA 清单。
// 不支持 LoRA 的模型立即清空已选条目；支持 LoRA 的模型先确认已选条目
// 仍在该通道与模型的清单里，确认完成前禁用生成。
export async function syncChannel() {
  const preset = currentPreset();
  const channel = resolveChannel();
  const model = channel === "npu" ? channelModelId() : "";
  const presetId = preset?.id ?? "";
  const switched = channel !== state.loraChannel || model !== state.loraModel || presetId !== state.loraPreset;
  const ticket = ++loraSyncTicket;
  const limit = preset === null ? 0 : (preset.loraLimit ?? 0);
  renderChannelBadge();
  if (preset !== null) {
    el.width.step = String(preset.sizeMultiple);
    el.height.step = String(preset.sizeMultiple);
  }
  if (limit === 0 && state.loras.length > 0) {
    const labels = state.loras.map((entry) => entry.label);
    state.loras = [];
    writeSettings();
    renderLoras();
    setStatus(
      "当前模型不支持 LoRA",
      labels.length <= 2 ? `已移除 ${labels.join("、")}` : `已移除 ${labels.slice(0, 2).join("、")} 等 ${labels.length} 个`,
    );
  }
  if (switched) {
    state.loraChecking = channel !== null && limit > 0 && state.loras.length > 0;
  }
  renderNotice();
  syncControls();
  if (!switched) {
    return;
  }
  try {
    await loadLoras(channel, model, { scopeChanged: true });
  } finally {
    if (ticket === loraSyncTicket) {
      syncControls();
    }
  }
}

document.addEventListener("loras-settled", () => {
  state.loraChecking = false;
  renderNotice();
  syncControls();
});

// 强制重读当前通道的 LoRA 清单。
export async function refreshLoras() {
  const channel = resolveChannel();
  return loadLoras(channel, channel === "npu" ? channelModelId() : "", { refresh: true });
}

// 参数变化后统一刷新尺寸高亮、提示与控件状态。
export function syncUi() {
  renderSizeChips();
  renderNotice();
  syncControls();
}