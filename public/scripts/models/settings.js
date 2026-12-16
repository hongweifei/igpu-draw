// 运行参数编辑器：保存单个运行方式的默认生成参数。

import { applyPresetDefaults } from "../generation/catalog/model-select.js";
import { syncUi } from "../generation/catalog/sync.js";
import { el, setStatus } from "../core/dom.js";
import { clearModelProfile, profileFor, saveModelProfile } from "./profiles.js";
import { channelSupportsPreview } from "../generation/preview.js";
import { writeSettings } from "../core/settings.js";
import { state } from "../core/store.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { numericField, selectorField } from "./form.js";
import { badge, openModelEditor, variantLabel } from "./shared.js";
import { modelState } from "./state.js";

function stepsField(preset, profile) {
  const value = profile?.steps ?? preset.steps;
  if (!Array.isArray(preset.stepsOptions)) {
    return numericField("默认步数", "steps", value, { min: 1, max: 100, step: 1 });
  }
  const field = create("label", "field");
  field.append(create("span", "field-label", "默认步数"));
  const select = create("select");
  select.name = "steps";
  for (const step of preset.stepsOptions) {
    const option = create("option", "", String(step));
    option.value = String(step);
    select.append(option);
  }
  select.value = String(value);
  field.append(select);
  return field;
}

function buildModelSettingsCard(preset, refresh) {
  const profile = profileFor(preset.id);
  const card = create("article", "model-card model-config");
  const head = create("header", "model-card-head");
  const title = create("div", "model-card-title");
  title.append(create("strong", "", preset.label));
  title.append(badge(preset.channelLabel, "channel"));
  if (preset.family) {
    title.append(badge(preset.family, "used"));
  }
  const custom = badge("已自定义", "custom");
  custom.hidden = profile === null;
  title.append(custom);
  head.append(title);
  card.append(head);
  if (preset.note !== "") {
    card.append(create("p", "model-card-note", preset.note));
  }

  const form = create("form", "model-config-form");
  const grid = create("div", "model-config-grid");
  grid.append(
    numericField("默认宽度", "width", profile?.width ?? preset.width, {
      min: 64,
      max: 4096,
      step: preset.sizeMultiple,
    }),
    numericField("默认高度", "height", profile?.height ?? preset.height, {
      min: 64,
      max: 4096,
      step: preset.sizeMultiple,
    }),
    stepsField(preset, profile),
    numericField("默认 CFG", "cfgScale", profile?.cfgScale ?? preset.cfgScale, {
      min: 0,
      max: 20,
      step: 0.1,
    }),
    numericField("默认张数", "batchSize", profile?.batchSize ?? 1, {
      min: 1,
      max: 8,
      step: 1,
    }),
    numericField("默认重绘强度", "strength", profile?.strength ?? 0.65, {
      min: 0.05,
      max: 1,
      step: 0.05,
    }),
    selectorField("默认采样器", "sampler", profile?.sampler ?? state.sampler ?? "", state.samplers),
    selectorField("默认调度器", "scheduler", profile?.scheduler ?? state.scheduler ?? "", state.schedulers),
  );

  const previewField = create("label", "field checkbox-field model-config-preview");
  previewField.append(create("span", "field-label", "默认实时预览"));
  const previewSwitch = create("span", "switch");
  const previewInput = create("input");
  previewInput.type = "checkbox";
  previewInput.name = "preview";
  const previewReady = channelSupportsPreview(preset.channel);
  previewInput.checked = previewReady ? (profile?.preview ?? true) : false;
  previewInput.disabled = !previewReady;
  const previewTrack = create("span", "switch-track");
  previewTrack.append(create("span", "switch-thumb"));
  previewSwitch.append(previewInput, previewTrack);
  previewField.append(previewSwitch);
  grid.append(previewField);

  const capabilities = create("div", "model-config-capabilities");
  capabilities.append(create("span", "model-config-cap-title", "模型能力"));
  const resolution = preset.fixedSize === true
    ? `${preset.width} × ${preset.height} 固定`
    : Array.isArray(preset.sizes) && preset.sizes.length > 0
      ? `${preset.sizes.length} 种官方尺寸`
      : `${preset.minSize ?? 64}–${preset.maxSize ?? 2048} · ${preset.sizeMultiple} 倍数`;
  capabilities.append(badge(resolution, "used"));
  capabilities.append(badge(`${preset.referenceLimit} 张参考图`, "used"));
  capabilities.append(badge(`${preset.loraLimit} 个 LoRA`, "used"));
  capabilities.append(badge(preset.mask ? "支持蒙版" : "无蒙版", "used"));
  capabilities.append(badge(preset.promptStyleLabel ?? "自然语言", "used"));
  grid.append(capabilities);
  form.append(grid);

  const actions = create("div", "model-config-actions");
  const stateText = create("span", "hint", profile === null ? "使用目录默认值" : "正在使用自定义默认值");
  const save = create("button", "primary small", "保存参数");
  save.type = "submit";
  const clear = makeButton("清除自定义", "ghost small", () => {
    clearModelProfile(preset.id);
    if (state.presetId === preset.id) {
      applyPresetDefaults();
      el.count.value = "1";
      el.denoisingStrength.value = "0.65";
      el.previewEnabled.checked = true;
      for (const [select, values, preferred] of [
        [el.samplerSelect, state.samplers, state.sampler],
        [el.schedulerSelect, state.schedulers, state.scheduler],
      ]) {
        if (values.includes(preferred)) {
          select.value = preferred;
        }
      }
      syncUi();
      writeSettings();
    }
    refresh();
    setStatus("运行参数已恢复", preset.label);
    showToast("已清除自定义参数", { detail: `${preset.label} 恢复目录默认值`, kind: "info" });
  });
  clear.disabled = profile === null;
  actions.append(stateText, clear, save);
  form.append(actions);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      saveModelProfile(preset, {
        width: form.elements.width.value,
        height: form.elements.height.value,
        steps: form.elements.steps.value,
        cfgScale: form.elements.cfgScale.value,
        batchSize: form.elements.batchSize.value,
        strength: form.elements.strength.value,
        sampler: form.elements.sampler.value,
        scheduler: form.elements.scheduler.value,
        preview: form.elements.preview.disabled ? false : form.elements.preview.checked,
      });
      if (state.presetId === preset.id) {
        applyPresetDefaults();
        syncUi();
        writeSettings();
      }
      custom.hidden = false;
      clear.disabled = false;
      stateText.textContent = "已保存为当前模型的默认值";
      setStatus("运行参数已保存", preset.label);
      showToast("运行参数已保存", {
        detail: `${preset.label} 切换回来时会自动应用`,
        kind: "success",
      });
    } catch (error) {
      stateText.textContent = error.message;
      setStatus("运行参数保存失败", error.message);
      showToast("运行参数保存失败", { detail: error.message, kind: "error" });
    }
  });

  card.append(form);
  return card;
}

export function openModelSettings(presetId = null, knownPreset = null) {
  const targetId = presetId ?? state.presetId;
  const preset = (knownPreset?.id === targetId ? knownPreset : null)
    ?? state.catalog.presets.find((item) => item.id === targetId)
    ?? modelState.baseView?.presets?.find((item) => item.id === targetId)
    ?? null;
  if (preset === null) {
    setStatus("运行参数不可用", "先选择一个模型");
    showToast("无法打开运行参数", { detail: "模型不存在，请刷新模型清单后重试", kind: "error" });
    return;
  }
  const show = () => {
    openModelEditor(
      "运行参数",
      `${preset.modelLabel} · ${variantLabel(preset)} · ${preset.channelLabel}`,
      buildModelSettingsCard(preset, show),
    );
  };
  try {
    show();
  } catch (error) {
    setStatus("运行参数打开失败", error.message);
    showToast("运行参数打开失败", { detail: error.message, kind: "error" });
  }
}
