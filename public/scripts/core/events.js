// 事件绑定：把控件与状态、请求串起来。

import { applyPresetDefaults } from "../generation/catalog/model-select.js";
import { renderSizeChips, syncControls } from "../generation/catalog/controls.js";
import { refreshLoras, syncChannel, syncUi } from "../generation/catalog/sync.js";
import { el, setStatus } from "./dom.js";
import { bindOverlayFocus } from "./focus.js";
import { checkEngineVersions, refreshEngines } from "../engines/index.js";
import { cancelCurrent, generate } from "../generation/generator/run.js";
import { clearResults } from "../results/gallery.js";
import { anyInspectorDrawerOpen, closeInspectorDrawer, revealTab } from "./layout.js";
import { clearLoras, loadLoras } from "../loras/load.js";
import { closeLoraSite } from "../sites/lora-site/lifecycle.js";
import { applyMask, bindMaskCanvas, clearMask, closeMaskEditor, openMaskEditor } from "../generation/mask.js";
import { startMetrics, stopMetrics } from "./metrics.js";
import { MAX_SEED, randomSeedValue } from "../generation/params.js";
import { closeModelEditor } from "../models/shared.js";
import { closeAiDraw } from "../assistant/ai-draw.js";
import { addReferences, clearReferences } from "../generation/references/actions.js";
import { renderReferences } from "../generation/references/render.js";
import { matchReferenceSize } from "../generation/references/size.js";
import { writeSettings } from "./settings.js";
import { closeSettings, registerSettingsSection } from "../settings/index.js";
import { cycleTheme } from "./theme.js";
import { closeViewer } from "../results/viewer.js";
import { INSPECTOR_TABS, state } from "./store.js";

function bindDropzone() {
  el.dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    el.dropzone.classList.add("dragover");
  });
  el.dropzone.addEventListener("dragleave", () => {
    el.dropzone.classList.remove("dragover");
  });
  el.dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    el.dropzone.classList.remove("dragover");
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length > 0) {
      addReferences(files);
    }
  });
  el.sourceInput.addEventListener("change", () => {
    const files = Array.from(el.sourceInput.files ?? []);
    if (files.length > 0) {
      addReferences(files);
    }
    el.sourceInput.value = "";
  });

  // 直接粘贴截图或复制的图片文件。
  document.addEventListener("paste", (event) => {
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file) => file !== null);
    if (files.length === 0) {
      return;
    }
    event.preventDefault();
    addReferences(files);
    revealTab("compose");
  });
}

function bindParameters() {
  el.modelSelect.addEventListener("change", () => {
    state.presetId = el.modelSelect.value;
    applyPresetDefaults();
    renderSizeChips();
    void syncChannel();
    writeSettings();
    document.dispatchEvent(new CustomEvent("model-selected"));
  });

  el.modes.addEventListener("click", (event) => {
    const button = event.target.closest(".mode-card");
    if (button === null) {
      return;
    }
    state.mode = button.dataset.mode;
    void syncChannel();
    writeSettings();
  });

  el.sizePresets.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip");
    if (chip === null) {
      return;
    }
    const [width, height] = chip.dataset.size.split("x");
    el.width.value = width;
    el.height.value = height;
    syncUi();
    writeSettings();
  });

  el.swapSize.addEventListener("click", () => {
    const width = el.width.value;
    el.width.value = el.height.value;
    el.height.value = width;
    syncUi();
    writeSettings();
  });

  el.randomSeed.addEventListener("click", () => {
    el.seed.value = String(randomSeedValue());
    writeSettings();
  });

  el.randomSeedMode.addEventListener("change", () => {
    if (!el.randomSeedMode.checked) {
      const current = Number(el.seed.value);
      if (el.seed.value.trim() === "" || !Number.isInteger(current) || current < 0 || current > MAX_SEED) {
        el.seed.value = String(randomSeedValue());
      }
    }
    syncControls();
    writeSettings();
  });

  for (const input of [
    el.width,
    el.height,
    el.steps,
    el.cfg,
    el.count,
    el.seed,
    el.prompt,
    el.negativePrompt,
    el.denoisingStrength,
    el.samplerSelect,
    el.schedulerSelect,
    el.previewEnabled,
    el.autoNsfw,
  ]) {
    input.addEventListener("change", () => {
      syncUi();
      writeSettings();
    });
  }
}

function bindMask() {
  el.referenceMatch.addEventListener("click", matchReferenceSize);
  el.clearReferences.addEventListener("click", clearReferences);
  el.maskEdit.addEventListener("click", openMaskEditor);
  el.maskClose.addEventListener("click", closeMaskEditor);
  el.maskApply.addEventListener("click", () => {
    applyMask()
      .then((applied) => {
        if (applied) {
          setStatus("蒙版已应用", "重新生成即可看到重绘结果");
        }
      })
      .catch((error) => setStatus("蒙版应用失败", error.message));
  });
  el.maskClear.addEventListener("click", clearMask);
  el.maskErase.addEventListener("click", () => {
    state.erasing = !state.erasing;
    el.maskErase.textContent = state.erasing ? "绘制" : "擦除";
    el.maskErase.setAttribute("aria-pressed", String(state.erasing));
  });
  el.brushSize.addEventListener("input", () => {
    state.brush = Number(el.brushSize.value);
    el.maskBrushValue.textContent = String(state.brush);
  });
  bindMaskCanvas();
}

function bindHeader() {
  el.themeToggle.addEventListener("click", () => {
    const label = cycleTheme();
    setStatus(`主题：${label}`, "");
  });

  el.engineDownloads.addEventListener("click", () => {
    document.dispatchEvent(new CustomEvent("open-downloads"));
  });
  el.engineRefresh.addEventListener("click", () => {
    refreshEngines();
  });
  el.engineCheck.addEventListener("click", () => {
    void checkEngineVersions();
  });
  registerSettingsSection("engine", () => {
    void refreshEngines();
  });
}

function bindStage() {
  el.generate.addEventListener("click", () => {
    if (state.busy) {
      if (state.jobKind === "generate" || state.jobKind === "load") {
        cancelCurrent().catch((error) => {
          setStatus("取消失败", error.message);
        });
      }
      return;
    }
    closeInspectorDrawer();
    generate();
  });

  el.cancelJob.addEventListener("click", () => {
    cancelCurrent().catch((error) => {
      setStatus("取消失败", error.message);
    });
  });

  el.clearResults.addEventListener("click", clearResults);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!el.modelEditorOverlay.hidden) {
        closeModelEditor();
        return;
      }
      if (!el.viewerOverlay.hidden) {
        closeViewer();
        return;
      }
      if (!el.modelSiteOverlay.hidden || !el.modelDetailOverlay.hidden) {
        return;
      }
      if (!el.settingsOverlay.hidden) {
        closeSettings();
        return;
      }
      if (!el.loraSiteOverlay.hidden) {
        closeLoraSite();
        return;
      }
      if (!el.maskOverlay.hidden) {
        closeMaskEditor();
        return;
      }
      if (!el.aiDrawOverlay.hidden) {
        closeAiDraw();
        return;
      }
      if (anyInspectorDrawerOpen()) {
        closeInspectorDrawer();
      }
      return;
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const index = Number(event.key) - 1;
      if (Number.isInteger(index) && index >= 0 && index < INSPECTOR_TABS.length) {
        event.preventDefault();
        revealTab(INSPECTOR_TABS[index]);
        return;
      }
    }

    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      closeInspectorDrawer();
      generate();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopMetrics();
      return;
    }
    startMetrics();
  });
}

function bindLoras() {
  let searchTimer = null;
  el.loraRefresh.addEventListener("click", () => {
    void refreshLoras();
  });
  el.loraSearch.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      void loadLoras(state.loraChannel, state.loraModel);
    }, 250);
  });
  el.loraMore.addEventListener("click", () => {
    void loadLoras(state.loraChannel, state.loraModel, {
      offset: state.loraCatalog.nextOffset ?? 0,
      append: true,
    });
  });
  el.clearLoras.addEventListener("click", clearLoras);
}

export function bindEvents() {
  bindHeader();
  bindParameters();
  bindMask();
  bindStage();
  bindLoras();
  bindOverlayFocus();
  bindDropzone();
  renderReferences();
  renderSizeChips();
}