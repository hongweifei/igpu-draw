// 发给助手的前端上下文快照：只包含选择有效 id 与校验约束所需的信息，并保持有界。

import { el } from "../../core/dom.js";
import { MODES, currentPreset, availablePresets, state } from "../../core/store.js";
import { gallery } from "../../results/gallery-state.js";

function boundedString(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : text.slice(0, maximum);
}

function cleanList(value, maximum, mapper) {
  return Array.isArray(value) ? value.slice(0, maximum).map(mapper) : [];
}

function presetSnapshot(preset) {
  if (preset === null || preset === undefined) {
    return null;
  }
  return {
    id: preset.id,
    label: preset.label,
    note: preset.note ?? "",
    channel: preset.channel,
    channelLabel: preset.channelLabel,
    width: preset.width,
    height: preset.height,
    minSize: preset.minSize ?? null,
    sizeMultiple: preset.sizeMultiple,
    maxSize: preset.maxSize ?? null,
    sizes: Array.isArray(preset.sizes) ? preset.sizes.slice(0, 30) : null,
    sizeOptions: Array.isArray(preset.sizeOptions) ? preset.sizeOptions.slice(0, 30) : [],
    fixedSize: preset.fixedSize === true,
    steps: preset.steps,
    stepsOptions: Array.isArray(preset.stepsOptions) ? preset.stepsOptions : null,
    cfgScale: preset.cfgScale,
    fixedBatch: preset.fixedBatch === true,
    upscale: preset.upscale === true,
    mask: preset.mask === true,
    referenceLimit: preset.referenceLimit ?? 0,
    requiresReference: preset.requiresReference === true,
    promptRequired: preset.promptRequired !== false,
    loraLimit: preset.loraLimit ?? 0,
    usable: preset.usable !== false,
  };
}

function candidateKind(item) {
  const type = item?.file?.type ?? "";
  if (type.startsWith("image/")) {
    return "image";
  }
  if (type.startsWith("video/")) {
    return "video";
  }
  return "image";
}

export function buildAssistantContext(candidates = []) {
  const preset = currentPreset();
  const presets = availablePresets().slice(0, 60).map(presetSnapshot);
  const seedText = el.seed.value.trim();
  const seedValue = Number(seedText);
  return {
    preset: presetSnapshot(preset),
    presetId: preset?.id ?? "",
    presets,
    mode: state.mode,
    modeLabel: MODES[state.mode]?.label ?? "",
    params: {
      prompt: boundedString(el.prompt.value.trim(), 2000),
      negativePrompt: boundedString(el.negativePrompt.value.trim(), 1000),
      width: Number(el.width.value) || null,
      height: Number(el.height.value) || null,
      steps: Number(el.steps.value) || null,
      cfg: Number(el.cfg.value) || null,
      seed: seedText !== "" && Number.isInteger(seedValue) ? seedValue : null,
      seedMode: el.randomSeedMode.checked ? "random" : "fixed",
      count: Number(el.count.value) || null,
      sampler: el.samplerSelect.value || "",
      scheduler: el.schedulerSelect.value || "",
      strength: Number(el.denoisingStrength.value) || null,
      maskPainted: state.mode === "inpaint" && state.maskPainted === true,
    },
    samplers: cleanList(state.samplers, 60, (item) => boundedString(String(item), 80)),
    schedulers: cleanList(state.schedulers, 60, (item) => boundedString(String(item), 80)),
    references: {
      count: state.references.length,
      limit: preset?.referenceLimit ?? 0,
    },
    loras: {
      channel: state.loraChannel,
      limit: preset?.loraLimit ?? 0,
      checking: state.loraChecking === true,
      selected: cleanList(state.loras, 20, (item) => ({
        id: boundedString(item.id, 200),
        label: boundedString(item.label, 120),
        trigger: boundedString(item.trigger ?? "", 160),
        weight: Number.isFinite(Number(item.weight)) ? Number(item.weight) : 1,
      })),
      available: cleanList(state.loraCatalog?.items, 120, (item) => ({
        id: boundedString(item.id, 200),
        label: boundedString(item.label, 120),
        trigger: boundedString(item.trigger ?? "", 160),
        baseModel: boundedString(item.baseModel ?? "", 80),
        status: boundedString(item.status ?? "", 30),
      })),
    },
    candidates: {
      count: candidates.length,
      items: candidates.slice(0, 10).map((item) => ({
        name: boundedString(item?.file?.name ?? "", 120),
        kind: candidateKind(item),
      })),
    },
    library: {
      scope: gallery.scope,
      total: gallery.total,
    },
    view: state.view,
  };
}
