// 启动流程：读取本地设置，拉取目录，绑定事件、面板与布局。

import { applyCurrentModelProfile, applyPresetDefaults, loadCatalog, renderSizeChips, syncChannel, syncControls } from "./catalog.js";
import { el, readPersistedStatus, restoreStatus, setStatus } from "./dom.js";
import { bindEvents } from "./events.js";
import { startDownloads } from "./downloads.js";
import { startInspector } from "./inspector.js";
import { startLayout } from "./layout.js";
import { bindLoraDetail } from "./loraDetail.js";
import { startLoraSite } from "./loraSite.js";
import { startMetrics } from "./metrics.js";
import { startModels } from "./models/manager.js";
import { startModelsPanel } from "./modelsPanel.js";
import { startModelSite } from "./modelSite.js";
import { restoreAssistant, startAssistant } from "./prompt.js";
import { renderReferences } from "./references.js";
import { startPreview } from "./preview.js";
import { restoreSettings } from "./settings.js";
import { recoverActiveJob } from "./generator.js";
import { refreshStatus } from "./status.js";
import { startTheme } from "./theme.js";
import { startGallery } from "./gallery.js";
import { bindViewer } from "./viewer.js";
import { state } from "./store.js";

async function boot() {
  const previousStatus = readPersistedStatus();
  startTheme();
  restoreSettings();
  restoreAssistant();
  state.brush = Number(el.brushSize.value);
  el.maskBrushValue.textContent = String(state.brush);

  bindEvents();
  startAssistant();
  startInspector();
  startLayout();
  startLoraSite();
  bindLoraDetail();
  startModels();
  startModelsPanel();
  startModelSite();
  startDownloads();
  bindViewer();
  startPreview();
  startMetrics();

  const presetChanged = await loadCatalog();
  if (presetChanged) {
    applyPresetDefaults();
  } else {
    applyCurrentModelProfile();
  }
  await refreshStatus();
  renderReferences();
  renderSizeChips();
  syncControls();
  startGallery();
  await syncChannel();
  const resumed = await recoverActiveJob();
  if (!resumed) {
    restoreStatus(previousStatus);
  }
}

boot().catch((error) => {
  setStatus("初始化失败", error.message);
});