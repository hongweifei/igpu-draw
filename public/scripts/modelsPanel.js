// 控制面板的模型页签：列出全部预设模型，点选后切换当前模型。

import { el, setStatus } from "./dom.js";
import { loadModelById } from "./generator.js";
import { openModelManager } from "./models/manager.js";
import { unloadAll } from "./status.js";
import { currentPreset, state } from "./store.js";
import { create } from "./ui.js";

function loadedPresets() {
  return new Set(
    Object.values(state.loaded)
      .map((entry) => entry.presetId)
      .filter((id) => typeof id === "string" && id !== ""),
  );
}

function matches(preset, keyword) {
  if (keyword === "") {
    return true;
  }
  return [preset.label, preset.channelLabel, preset.family, preset.recipe]
    .filter((value) => typeof value === "string")
    .some((value) => value.toLowerCase().includes(keyword));
}

function selectPreset(preset) {
  el.modelSelect.value = preset.id;
  el.modelSelect.dispatchEvent(new Event("change", { bubbles: true }));
  setStatus("已切换模型", `${preset.label} · ${preset.channelLabel}`);
}

async function loadPreset(preset, button) {
  if (state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再装载模型");
    return;
  }
  button.disabled = true;
  try {
    await loadModelById(preset.id, preset.channel);
  } catch (error) {
    setStatus("装载失败", error.message);
  } finally {
    button.disabled = false;
  }
}

async function unloadPreset(preset, button) {
  if (state.busy) {
    setStatus("当前有作业正在运行", "结束或停止后再卸载模型");
    return;
  }
  button.disabled = true;
  try {
    await unloadAll(preset.channel);
  } catch (error) {
    setStatus("卸载失败", error.message);
  } finally {
    button.disabled = false;
  }
}

function buildRow(preset, loaded) {
  const selected = preset.id === state.presetId;
  const row = create("div", "lora-item model-item");
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.setAttribute("aria-pressed", String(selected));
  row.classList.toggle("selected", selected);
  row.title = `${preset.label} · ${preset.channelLabel}`;
  row.append(create("span", "lora-check", "✓"));

  const text = create("span", "lora-text");
  text.append(create("span", "lora-name", preset.label));
  const details = [
    preset.channelLabel,
    `${preset.steps} 步`,
    `${preset.width}×${preset.height}`,
    preset.custom === true ? "自定义" : "",
  ].filter((value) => value !== "");
  text.append(create("span", "lora-trigger", details.join(" · ")));
  row.append(text);

  const stateText = [
    selected ? "当前" : "",
    loaded ? "已装载" : "",
  ].filter((value) => value !== "").join(" · ") || preset.channelLabel;
  row.append(create("span", selected || loaded ? "lora-state ready" : "lora-state", stateText));

  const action = create("button", loaded ? "ghost tiny danger-text model-load" : "ghost tiny model-load", loaded ? "卸载" : "装载");
  action.type = "button";
  action.disabled = state.busy;
  action.title = loaded ? `卸载 ${preset.label}` : `装载 ${preset.label}`;
  action.addEventListener("click", (event) => {
    event.stopPropagation();
    if (loaded) {
      void unloadPreset(preset, action);
    } else {
      void loadPreset(preset, action);
    }
  });
  row.append(action);

  row.addEventListener("click", (event) => {
    if (event.target.closest(".model-load") !== null) {
      return;
    }
    selectPreset(preset);
  });
  row.addEventListener("keydown", (event) => {
    if (event.target !== row) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectPreset(preset);
    }
  });
  return row;
}

export function renderModelsPanel() {
  const presets = state.catalog.presets ?? [];
  el.modelTabCount.textContent = String(presets.length);
  const current = currentPreset();
  const loaded = loadedPresets();
  el.modelTabSource.textContent = current === null
    ? "尚未选择模型"
    : [
        `当前：${current.label}`,
        current.channelLabel,
        loaded.has(current.id) ? "已装载" : "未装载",
      ].join(" · ");

  const keyword = el.modelTabSearch.value.trim().toLowerCase();
  const visible = presets.filter((preset) => matches(preset, keyword));
  el.modelTabList.innerHTML = "";
  if (visible.length === 0) {
    el.modelTabList.append(create("p", "resource-empty", presets.length === 0 ? "模型目录尚未读取。" : "没有匹配的模型。"));
    return;
  }
  for (const preset of visible) {
    el.modelTabList.append(buildRow(preset, loaded.has(preset.id)));
  }
}

export function startModelsPanel() {
  el.modelTabSearch.addEventListener("input", renderModelsPanel);
  el.modelTabManage.addEventListener("click", () => {
    openModelManager("base");
  });
  el.modelTabSite.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("open-model-site"));
  });
  document.addEventListener("catalog-updated", renderModelsPanel);
  document.addEventListener("model-selected", renderModelsPanel);
  document.addEventListener("loaded-models-changed", renderModelsPanel);
  document.addEventListener("job-state-change", renderModelsPanel);
  document.addEventListener("inspector-tab-change", (event) => {
    if (event.detail === "models") {
      renderModelsPanel();
    }
  });
  renderModelsPanel();
}
