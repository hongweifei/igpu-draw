// 启动流程：读取本地设置，拉取目录，绑定事件、面板与布局。

import { startAuth } from "./auth/index.js";
import { applyCurrentModelProfile, applyPresetDefaults, loadCatalog, renderSizeChips, syncChannel, syncControls } from "./generation/catalog.js";
import { el, readPersistedStatus, restoreStatus, setStatus } from "./core/dom.js";
import { bindEvents } from "./core/events.js";
import { startDirectories } from "./directories/index.js";
import { startNodes } from "./nodes/index.js";
import { startDownloads } from "./downloads/index.js";
import { startInspector } from "./core/inspector.js";
import { startLayout } from "./core/layout.js";
import { startViews } from "./core/views.js";
import { bindLoraDetail } from "./sites/lora-detail.js";
import { startLoraSite } from "./sites/lora-site.js";
import { startMetrics } from "./core/metrics.js";
import { startModelPicker } from "./models/picker.js";
import { startModels } from "./models/manager.js";
import { startSettings } from "./settings/index.js";
import { startModelSite } from "./sites/model-site.js";
import { startAssistantSettings } from "./assistant/settings.js";
import { startWebConfig } from "./assistant/web-config.js";
import { startGatewaySettings } from "./gateway/settings.js";
import { startAiDraw } from "./assistant/ai-draw.js";
import { renderReferences } from "./generation/references.js";
import "./generation/reference-library.js";
import { startPreview } from "./generation/preview.js";
import { restoreSettings } from "./core/settings.js";
import { recoverActiveJob } from "./generation/generator.js";
import { refreshStatus } from "./generation/status.js";
import { startTheme } from "./core/theme.js";
import { startAccount } from "./account/index.js";
import { startMembers } from "./account/members.js";
import { startRequests } from "./account/requests.js";
import { setSessionUser, isAdmin } from "./core/session.js";
import { startGallery } from "./results/gallery.js";
import { bindViewer } from "./results/viewer.js";
import { startCreationCanvas } from "./generation/canvas.js";
import { startWorkflowPage } from "./workflows/page.js";
import { state } from "./core/store.js";
import { startViewport } from "./core/viewport.js";

function refreshCatalog() {
  void loadCatalog().then((changed) => {
    if (changed) {
      applyPresetDefaults();
    } else {
      applyCurrentModelProfile();
    }
    renderSizeChips();
    syncControls();
    void syncChannel();
  });
}

document.addEventListener("online-models-changed", refreshCatalog);
document.addEventListener("model-catalog-changed", refreshCatalog);

async function boot() {
  startViewport();
  startTheme();
  const account = await startAuth();
  if (account === null) {
    return;
  }
  const previousStatus = readPersistedStatus();
  setSessionUser(account.user);
  startAccount(account.user);
  restoreSettings();
  state.brush = Number(el.brushSize.value);
  el.maskBrushValue.textContent = String(state.brush);

  bindEvents();
  startAssistantSettings();
  startWebConfig();
  startGatewaySettings();
  startAiDraw();
  startInspector();
  startLayout();
  startWorkflowPage();
  startViews();
  startLoraSite();
  bindLoraDetail();
  startModels();
  startSettings();
  if (isAdmin()) {
    startDirectories();
    startNodes();
  }
  startMembers();
  startRequests();
  startModelPicker();
  startModelSite();
  if (isAdmin()) {
    startDownloads();
  } else {
    el.downloadToggle.hidden = true;
  }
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
  startCreationCanvas();
  await syncChannel();
  const resumed = await recoverActiveJob();
  if (!resumed) {
    restoreStatus(previousStatus);
  }
}

boot().catch((error) => {
  setStatus("初始化失败", error.message);
});