// 请求特征与通道能力判断：当前通道能否承接本次生成。
import { el } from "../../core/dom.js";
import { currentPreset, state } from "../../core/store.js";

export function requestFeatures() {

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

export function channelNote(channel) {
  return state.catalog.channels.find((item) => item.id === channel)?.note ?? "";
}

// 通道接不住本次请求的原因。
export function channelRejection(preset, features) {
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
export function weightRejection(preset) {
  if (preset !== null && preset.channel === "npu" && preset.weightsReady === false) {
    return "权重尚未准备，请先在引擎面板准备";
  }
  return "";
}

// 模型只接受固定步数时，填错就是白等一趟。
export function stepRejection(preset) {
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
export function sizeRejection(preset) {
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
export function referenceLimit() {
  const preset = currentPreset();
  return preset === null ? 0 : preset.referenceLimit;
}
