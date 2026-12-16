// 启动流程：读取本地设置，拉取目录，绑定事件、面板与布局。

import { startAuth } from "./auth/index.js";
import { finishBoot, showBoot, updateBoot } from "./core/boot.js";
import { applyCurrentModelProfile, applyPresetDefaults, loadCatalog } from "./generation/catalog/model-select.js";
import { renderSizeChips, syncControls } from "./generation/catalog/controls.js";
import { syncChannel } from "./generation/catalog/sync.js";
import { el, readPersistedStatus, restoreStatus, setStatus } from "./core/dom.js";
import { bindEvents } from "./core/events.js";
import { startDirectories } from "./directories/index.js";
import { startRuntimeSettings } from "./runtime/index.js";
import { startNodes } from "./nodes/index.js";
import { startNodeContext } from "./nodes/context.js";
import { startDownloads } from "./downloads/index.js";
import { startInspector } from "./core/inspector.js";
import { startLayout } from "./core/layout.js";
import { startSheets } from "./core/sheet.js";
import { startViews } from "./core/views.js";
import { bindLoraDetail } from "./sites/lora-detail.js";
import { startLoraSite } from "./sites/lora-site/start.js";
import { startMetrics } from "./core/metrics.js";
import { startModelPicker } from "./models/picker.js";
import { startModels } from "./models/manager.js";
import { startSettings } from "./settings/index.js";
import { startModelSite } from "./sites/model-site/start.js";
import { startAssistantSettings } from "./assistant/settings.js";
import { startWebConfig } from "./assistant/web-config.js";
import { startGatewaySettings } from "./gateway/settings.js";
import { startAiDraw } from "./assistant/ai-draw.js";
import { renderReferences } from "./generation/references/render.js";
import "./generation/reference-library.js";
import { startPreview } from "./generation/preview.js";
import { restoreSettings } from "./core/settings.js";
import { recoverActiveJob } from "./generation/generator/run.js";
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

let catalogRefresh = null;

function refreshCatalog() {
  if (catalogRefresh !== null) {
    return catalogRefresh;
  }
  const run = (async () => {
    const changed = await loadCatalog();
    if (changed) {
      applyPresetDefaults();
    } else {
      applyCurrentModelProfile();
    }
    renderSizeChips();
    syncControls();
    await syncChannel();
  })();
  const current = run.finally(() => {
    if (catalogRefresh === current) {
      catalogRefresh = null;
    }
  });
  catalogRefresh = current;
  return current;
}

document.addEventListener("online-models-changed", refreshCatalog);
document.addEventListener("model-catalog-changed", refreshCatalog);
document.addEventListener("node-changed", () => {
  void refreshCatalog().then(async () => {
    await refreshStatus();
    renderSizeChips();
    syncControls();
  });
});

async function boot() {
  startViewport();
  startTheme();
  const account = await startAuth();
  if (account === null) {
    return;
  }
  showBoot();
  try {
    await initialize(account);
  } finally {
    await finishBoot();
  }
}

async function initialize(account) {
  const previousStatus = readPersistedStatus();
  setSessionUser(account.user);
  startAccount(account.user);
  restoreSettings();
  await startNodeContext();
  state.brush = Number(el.brushSize.value);
  el.maskBrushValue.textContent = String(state.brush);

  bindEvents();
  startAssistantSettings();
  startWebConfig();
  startGatewaySettings();
  startAiDraw();
  startInspector();
  startLayout();
  startSheets();
  startWorkflowPage();

  startViews();
  startLoraSite();
  bindLoraDetail();
  startModels();
  startSettings();
  if (isAdmin()) {
    startDirectories();
    startRuntimeSettings();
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

  updateBoot("正在检测硬件", "正在读取 GPU、驱动与本地推理引擎…");
  const presetChanged = await loadCatalog();
  const hardware = state.catalog.hardware;
  updateBoot(
    "正在准备推理通道",
    hardware === undefined || hardware === null
      ? "正在读取本地引擎状态…"
      : `${hardware.vendorLabel ?? "硬件"} · ${hardware.name || "当前 GPU"} · 正在选择推理通道…`,
  );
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