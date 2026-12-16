// 生成参数的读取与请求体组装。

import { el } from "../core/dom.js";
import { referenceBase64List } from "./references/size.js";
import { writeSettings } from "../core/settings.js";
import { MODES, currentPreset, state } from "../core/store.js";

export const MAX_SEED = 2147483647;

export function randomSeedValue() {
  return Math.floor(Math.random() * (MAX_SEED + 1));
}

function readSeed() {
  if (el.randomSeedMode.checked) {
    return randomSeedValue();
  }
  const text = el.seed.value.trim();
  if (text === "") {
    throw new Error("请填写固定种子，或开启随机种子");
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > MAX_SEED) {
    throw new Error(`固定种子需要是 0 到 ${MAX_SEED} 的整数`);
  }
  return value;
}

function readSize() {
  const preset = currentPreset();
  const width = Number(el.width.value);
  const height = Number(el.height.value);
  const minSize = preset?.minSize ?? 64;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < minSize || height < minSize) {
    throw new Error(`宽度与高度需要是不小于 ${minSize} 的整数`);
  }
  const multiple = Math.max(1, Number(preset?.sizeMultiple) || 1);
  if (width % multiple !== 0 || height % multiple !== 0) {
    throw new Error(`宽度与高度需要是 ${multiple} 的倍数`);
  }
  if (preset?.fixedSize === true && (width !== preset.width || height !== preset.height)) {
    throw new Error(`${preset.label} 固定使用 ${preset.width} × ${preset.height}`);
  }
  if (preset?.upscale === true && width !== height) {
    throw new Error("放大输出需要是正方形");
  }
  if (Array.isArray(preset?.sizes) && !preset.sizes.includes(`${width}x${height}`)) {
    throw new Error(`${preset.label} 不接受 ${width} × ${height}，请从官方尺寸中选择`);
  }
  return { width, height };
}

// 校验参数并组装成服务端认识的请求体。
export async function buildRequest() {
  const preset = currentPreset();
  if (preset === null) {
    throw new Error("请先选择模型");
  }
  const promptRequired = preset.promptRequired !== false;
  const prompt = el.prompt.value.trim();
  if (promptRequired && prompt === "") {
    throw new Error("请填写提示词");
  }
  const mode = MODES[state.mode];
  const references = state.mode === "generations" ? [] : await referenceBase64List();
  if (mode.mask) {
    if (references.length === 0) {
      throw new Error("局部重绘需要先添加一张底图");
    }
    if (!state.maskPainted) {
      throw new Error("请在底图上涂抹需要重绘的区域");
    }
  }
  if (state.mode === "edits" && references.length === 0) {
    throw new Error("图生图需要先添加一张参考图");
  }

  const size = readSize();
  const seed = readSeed();
  state.seedUsed = seed;
  el.seed.value = String(seed);
  const batchSize = Number(el.count.value);
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 8) {
    throw new Error("图片数量需要是 1 到 8 的整数");
  }
  if (preset.fixedBatch === true && batchSize !== 1) {
    throw new Error(`${preset.label} 每次只生成一张图片`);
  }
  const options = {
    prompt,
    negativePrompt: el.negativePrompt.value.trim(),
    steps: Number(el.steps.value),
    cfgScale: Number(el.cfg.value),
    width: size.width,
    height: size.height,
    seed,
    sampler: el.samplerSelect.value,
    scheduler: el.schedulerSelect.value,
    batchSize,
    strength: Number(el.denoisingStrength.value),
    preview: el.previewEnabled.checked,
    autoNsfw: el.autoNsfw.checked,
    references,
    mode: state.mode,
    seedMode: el.randomSeedMode.checked ? "random" : "fixed",
    loras: state.loras.map((item) => ({
      id: item.id,
      file: item.file,
      weight: item.weight,
      label: item.label,
      trigger: item.trigger,
    })),
  };
  if (mode.mask) {
    options.mask = state.maskBase64;
  }
  writeSettings();
  return { preset: preset.id, options };
}