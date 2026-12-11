// 模型参数页签：每个模型独立的默认生成参数与能力展示。

import { applyPresetDefaults, syncUi } from "../catalog.js";
import { el, setStatus } from "../dom.js";
import { clearModelProfile, profileFor, saveModelProfile } from "../modelSettings.js";
import { channelSupportsPreview } from "../preview.js";
import { writeSettings } from "../settings.js";
import { state } from "../store.js";
import { showToast } from "../toast.js";
import { create, makeButton } from "../ui.js";
import { badge, numericField, sectionTitle, selectorField, summary } from "./shared.js";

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

function buildModelSettingsCard(preset) {
  const profile = profileFor(preset.id);
  const card = create("article", "resource-preset model-config");
  const head = create("div", "resource-preset-head");
  head.append(create("strong", "", preset.label));
  head.append(badge(preset.channelLabel, "channel"));
  if (preset.family) {
    head.append(badge(preset.family, "used"));
  }
  const custom = badge("已自定义", "custom");
  custom.hidden = profile === null;
  head.append(custom);
  card.append(head);
  if (preset.note !== "") {
    card.append(create("p", "hint", preset.note));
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
    renderModelSettings();
    setStatus("模型参数已恢复", preset.label);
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
      updateModelSettingsSummary();
      setStatus("模型参数已保存", preset.label);
      showToast("模型参数已保存", {
        detail: `${preset.label} 切换回来时会自动应用`,
        kind: "success",
      });
    } catch (error) {
      stateText.textContent = error.message;
      setStatus("模型参数保存失败", error.message);
      showToast("模型参数保存失败", { detail: error.message, kind: "error" });
    }
  });

  card.append(form);
  return card;
}

function updateModelSettingsSummary() {
  const presets = state.catalog.presets ?? [];
  const customized = presets.filter((preset) => profileFor(preset.id) !== null).length;
  const title = el.modelBody.querySelector(".resource-summary strong");
  if (title !== null) {
    title.textContent = `${presets.length} 个模型 · ${customized} 个已自定义`;
  }
}

export function renderModelSettings() {
  el.modelBody.innerHTML = "";
  const presets = state.catalog.presets ?? [];
  if (presets.length === 0) {
    el.modelBody.append(create("p", "resource-empty", "模型目录尚未读取。"));
    return;
  }
  const customized = presets.filter((preset) => profileFor(preset.id) !== null).length;
  el.modelBody.append(
    summary(
      `${presets.length} 个模型 · ${customized} 个已自定义`,
      "每个模型保存独立的默认生成参数；切换模型时自动应用。",
    ),
  );
  el.modelBody.append(sectionTitle("默认生成参数", "采样器与调度器来自当前后端的可用清单"));
  const list = create("div", "model-config-list");
  for (const preset of presets) {
    list.append(buildModelSettingsCard(preset));
  }
  el.modelBody.append(list);
}
