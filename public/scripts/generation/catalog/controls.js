// 尺寸快捷按钮与生成控件可用状态。
import { el } from "../../core/dom.js";
import { MODES, currentPreset, state } from "../../core/store.js";
import { makeOption } from "../../core/ui.js";
import { channelSupportsPreview } from "../preview.js";
import {
  channelRejection,
  referenceLimit,
  requestFeatures,
  resolveChannel,
  sizeRejection,
  stepRejection,
  weightRejection,
} from "./channels.js";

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

