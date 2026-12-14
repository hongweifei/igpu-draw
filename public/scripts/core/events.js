// 事件绑定：把控件与状态、请求串起来。

import { applyPresetDefaults, refreshLoras, renderSizeChips, syncChannel, syncControls, syncUi } from "../generation/catalog.js";
import { el, setStatus } from "./dom.js";
import { checkEngineVersions, refreshEngines } from "../engines/index.js";
import { cancelCurrent, generate } from "../generation/generator.js";
import { clearResults } from "../results/gallery.js";
import { anyInspectorDrawerOpen, closeInspectorDrawer, revealTab } from "./layout.js";
import { clearLoras, loadLoras } from "../loras/index.js";
import { closeLoraSite } from "../sites/lora-site.js";
import { applyMask, bindMaskCanvas, clearMask, closeMaskEditor, openMaskEditor } from "../generation/mask.js";
import { startMetrics, stopMetrics } from "./metrics.js";
import { MAX_SEED, randomSeedValue } from "../generation/params.js";
import { closeModelEditor } from "../models/shared.js";
import { closeAiDraw } from "../assistant/ai-draw.js";
import { addReferences, clearReferences, matchReferenceSize, renderReferences } from "../generation/references.js";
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

// 浮层打开时把初始焦点放到浮层内，关闭后还给触发元素；Tab 在浮层内循环。
const OVERLAY_FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function visibleOverlay() {
  const nodes = document.querySelectorAll(".overlay:not([hidden])");
  return nodes.length === 0 ? null : nodes[nodes.length - 1];
}

function overlayFocusables(root) {
  return [...root.querySelectorAll(OVERLAY_FOCUSABLE)].filter(
    (node) => node.getClientRects().length > 0,
  );
}

function bindOverlayFocus() {
  let current = null;
  let returnFocus = null;

  const sync = () => {
    const overlay = visibleOverlay();
    if (overlay === current) {
      return;
    }
    if (overlay !== null) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && !overlay.contains(active)) {
        returnFocus = active;
      }
      requestAnimationFrame(() => {
        if (overlay.hidden || overlay.contains(document.activeElement)) {
          return;
        }
        const nodes = overlayFocusables(overlay);
        if (nodes.length > 0) {
          nodes[0].focus({ preventScroll: true });
        } else {
          overlay.tabIndex = -1;
          overlay.focus({ preventScroll: true });
        }
      });
    } else if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({ preventScroll: true });
      returnFocus = null;
    }
    current = overlay;
  };

  const observer = new MutationObserver(sync);
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") {
      return;
    }
    const overlay = visibleOverlay();
    if (overlay === null) {
      return;
    }
    const nodes = overlayFocusables(overlay);
    if (nodes.length === 0) {
      event.preventDefault();
      overlay.tabIndex = -1;
      overlay.focus();
      return;
    }
    const active = document.activeElement;
    const index = nodes.indexOf(active);
    if (!overlay.contains(active) || index === -1) {
      event.preventDefault();
      nodes[0].focus();
      return;
    }
    if (!event.shiftKey && index === nodes.length - 1) {
      event.preventDefault();
      nodes[0].focus();
    } else if (event.shiftKey && index === 0) {
      event.preventDefault();
      nodes[nodes.length - 1].focus();
    }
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