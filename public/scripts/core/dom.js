// 页面元素引用与通用小工具。

export const el = {
  workspace: document.getElementById("workspace"),
  primaryNav: document.getElementById("primaryNav"),
  libraryNavCount: document.getElementById("libraryNavCount"),
  workflowPage: document.getElementById("workflowPage"),
  creationViewport: document.querySelector(".creation-viewport"),
  creationOutput: document.getElementById("creationOutput"),
  creationMeta: document.getElementById("creationMeta"),
  creationDetails: document.getElementById("creationDetails"),
  creationLibrary: document.getElementById("creationLibrary"),

  modelSelect: document.getElementById("modelSelect"),
  modelPickerToggle: document.getElementById("modelPickerToggle"),
  modelPickerPanel: document.getElementById("modelPickerPanel"),
  modelPickerName: document.getElementById("modelPickerName"),
  modelPickerVariant: document.getElementById("modelPickerVariant"),
  modelPickerSearch: document.getElementById("modelPickerSearch"),
  modelPickerList: document.getElementById("modelPickerList"),
  modelPickerManage: document.getElementById("modelPickerManage"),
  modelPickerSite: document.getElementById("modelPickerSite"),
  channelBadge: document.getElementById("channelBadge"),
  themeToggle: document.getElementById("themeToggle"),
  downloadToggle: document.getElementById("downloadToggle"),
  downloadBadge: document.getElementById("downloadBadge"),
  downloadClear: document.getElementById("downloadClear"),
  downloadAddModel: document.getElementById("downloadAddModel"),
  downloadPauseAll: document.getElementById("downloadPauseAll"),
  downloadResumeAll: document.getElementById("downloadResumeAll"),
  downloadFilters: document.getElementById("downloadFilters"),
  downloadList: document.getElementById("downloadList"),
  downloadStatus: document.getElementById("downloadStatus"),
  downloadRefresh: document.getElementById("downloadRefresh"),
  settingsToggle: document.getElementById("settingsToggle"),
  settingsOverlay: document.getElementById("settingsOverlay"),
  settingsClose: document.getElementById("settingsClose"),
  settingsNav: document.getElementById("settingsNav"),
  modelRefresh: document.getElementById("modelRefresh"),
  modelTabs: document.getElementById("modelTabs"),
  modelEditorOverlay: document.getElementById("modelEditorOverlay"),
  modelEditorTitle: document.getElementById("modelEditorTitle"),
  modelEditorHint: document.getElementById("modelEditorHint"),
  modelEditorBody: document.getElementById("modelEditorBody"),
  modelEditorClose: document.getElementById("modelEditorClose"),
  modelBody: document.getElementById("modelBody"),
  modelStatus: document.getElementById("modelStatus"),
  modelOnlineSave: document.getElementById("modelOnlineSave"),
  modelSite: document.getElementById("modelSite"),
  modelDownloads: document.getElementById("modelDownloads"),
  inspectorToggle: document.getElementById("inspectorToggle"),
  serviceStatus: document.getElementById("serviceStatus"),
  serviceText: document.getElementById("serviceText"),

  inspector: document.querySelector(".inspector"),
  inspectorClose: document.getElementById("inspectorClose"),
  inspectorTabs: document.getElementById("inspectorTabs"),
  inspectorBody: document.getElementById("inspectorBody"),
  loraTabCount: document.getElementById("loraTabCount"),
  runSummary: document.getElementById("runSummary"),
  scrim: document.getElementById("scrim"),

  modes: document.getElementById("modes"),
  modelNotice: document.getElementById("modelNotice"),
  aiDrawOpen: document.getElementById("aiDrawOpen"),
  aiDrawOverlay: document.getElementById("aiDrawOverlay"),
  aiDrawChat: document.getElementById("aiDrawChat"),
  aiDrawError: document.getElementById("aiDrawError"),
  aiDrawForm: document.getElementById("aiDrawForm"),
  aiDrawInput: document.getElementById("aiDrawInput"),
  aiDrawSend: document.getElementById("aiDrawSend"),
  aiDrawClose: document.getElementById("aiDrawClose"),
  aiDrawReset: document.getElementById("aiDrawReset"),
  aiDrawSettings: document.getElementById("aiDrawSettings"),
  aiDrawImagePicker: document.getElementById("aiDrawImagePicker"),
  aiDrawImageToggle: document.getElementById("aiDrawImageToggle"),
  aiDrawImageValue: document.getElementById("aiDrawImageValue"),
  aiDrawImagePanel: document.getElementById("aiDrawImagePanel"),
  aiDrawStylePicker: document.getElementById("aiDrawStylePicker"),
  aiDrawStyleToggle: document.getElementById("aiDrawStyleToggle"),
  aiDrawStyleValue: document.getElementById("aiDrawStyleValue"),
  aiDrawStylePanel: document.getElementById("aiDrawStylePanel"),
  aiDrawContext: document.getElementById("aiDrawContext"),
  aiDrawContextUsage: document.getElementById("aiDrawContextUsage"),
  aiDrawMedia: document.getElementById("aiDrawMedia"),
  aiDrawLibrary: document.getElementById("aiDrawLibrary"),
  aiDrawAttach: document.getElementById("aiDrawAttach"),
  aiDrawCandidates: document.getElementById("aiDrawCandidates"),
  assistantForm: document.getElementById("assistantForm"),
  assistantContext: document.getElementById("assistantContext"),
  assistantError: document.getElementById("assistantError"),
  assistantCancel: document.getElementById("assistantCancel"),
  assistantClear: document.getElementById("assistantClear"),
  assistantImageModel: document.getElementById("assistantImageModel"),
  assistantPromptStyle: document.getElementById("assistantPromptStyle"),
  assistantToolMode: document.getElementById("assistantToolMode"),
  assistantWebEnabled: document.getElementById("assistantWebEnabled"),
  assistantReadEnabled: document.getElementById("assistantReadEnabled"),
  assistantReadRoots: document.getElementById("assistantReadRoots"),
  assistantWebSettings: document.getElementById("assistantWebSettings"),
  webSearchBody: document.getElementById("webSearchBody"),
  webSearchStatus: document.getElementById("webSearchStatus"),
  webSearchSave: document.getElementById("webSearchSave"),
  webSearchCancel: document.getElementById("webSearchCancel"),
  gatewayBody: document.getElementById("gatewayBody"),
  gatewayStatus: document.getElementById("gatewayStatus"),
  gatewayRefresh: document.getElementById("gatewayRefresh"),
  assistantOnlineModel: document.getElementById("assistantOnlineModel"),
  assistantModelCapabilities: document.getElementById("assistantModelCapabilities"),
  assistantManageModels: document.getElementById("assistantManageModels"),
  prompt: document.getElementById("prompt"),
  negativePrompt: document.getElementById("negativePrompt"),

  referenceSection: document.getElementById("referenceSection"),
  dropzone: document.getElementById("dropzone"),
  sourceInput: document.getElementById("sourceInput"),
  referenceGrid: document.getElementById("referenceGrid"),
  referenceCount: document.getElementById("referenceCount"),
  referenceHint: document.getElementById("referenceHint"),
  referenceLibraryOpen: document.getElementById("referenceLibraryOpen"),
  referenceLibraryOverlay: document.getElementById("referenceLibraryOverlay"),
  referenceLibraryTitle: document.getElementById("referenceLibraryTitle"),
  referenceLibraryHint: document.getElementById("referenceLibraryHint"),
  referenceLibraryClose: document.getElementById("referenceLibraryClose"),
  referenceLibraryCancel: document.getElementById("referenceLibraryCancel"),
  referenceLibraryConfirm: document.getElementById("referenceLibraryConfirm"),
  referenceLibrarySearch: document.getElementById("referenceLibrarySearch"),
  referenceLibraryGrid: document.getElementById("referenceLibraryGrid"),
  referenceLibraryMore: document.getElementById("referenceLibraryMore"),
  referenceLibraryStatus: document.getElementById("referenceLibraryStatus"),
  referenceLibraryCount: document.getElementById("referenceLibraryCount"),
  referenceMatch: document.getElementById("referenceMatch"),
  clearReferences: document.getElementById("clearReferences"),
  maskEdit: document.getElementById("maskEdit"),

  sizePresets: document.getElementById("sizePresets"),
  width: document.getElementById("width"),
  height: document.getElementById("height"),
  swapSize: document.getElementById("swapSize"),
  steps: document.getElementById("steps"),
  stepOptions: document.getElementById("stepOptions"),
  cfg: document.getElementById("cfg"),
  count: document.getElementById("count"),
  seed: document.getElementById("seed"),
  randomSeed: document.getElementById("randomSeed"),
  randomSeedMode: document.getElementById("randomSeedMode"),
  samplerSelect: document.getElementById("samplerSelect"),
  schedulerSelect: document.getElementById("schedulerSelect"),
  denoisingStrength: document.getElementById("denoisingStrength"),
  previewEnabled: document.getElementById("previewEnabled"),
  autoNsfw: document.getElementById("autoNsfw"),
  generate: document.getElementById("generate"),

  resultCount: document.getElementById("resultCount"),
  clearResults: document.getElementById("clearResults"),
  resultMore: document.getElementById("resultMore"),
  librarySearch: document.getElementById("librarySearch"),
  libraryFilterToggle: document.getElementById("libraryFilterToggle"),
  librarySort: document.getElementById("librarySort"),
  libraryMedia: document.getElementById("libraryMedia"),
  libraryChannel: document.getElementById("libraryChannel"),
  libraryRefresh: document.getElementById("libraryRefresh"),
  librarySelect: document.getElementById("librarySelect"),
  libraryBulk: document.getElementById("libraryBulk"),
  librarySelectionCount: document.getElementById("librarySelectionCount"),
  libraryFavorite: document.getElementById("libraryFavorite"),
  libraryUnfavorite: document.getElementById("libraryUnfavorite"),
  libraryPrivate: document.getElementById("libraryPrivate"),
  libraryDelete: document.getElementById("libraryDelete"),
  libraryCancelSelection: document.getElementById("libraryCancelSelection"),
  emptyAction: document.getElementById("emptyAction"),
  resultContentFilter: document.getElementById("resultContentFilter"),
  resultFavoriteOnly: document.getElementById("resultFavoriteOnly"),
  resultNsfwMode: document.getElementById("resultNsfwMode"),
  privateSpace: document.getElementById("privateSpace"),
  stageTitle: document.getElementById("stageTitle"),
  gallery: document.getElementById("gallery"),
  emptyState: document.getElementById("emptyState"),
  jobBanner: document.getElementById("jobBanner"),
  jobTitle: document.getElementById("jobTitle"),
  jobDetail: document.getElementById("jobDetail"),
  jobFill: document.getElementById("jobFill"),
  cancelJob: document.getElementById("cancelJob"),
  loraRefresh: document.getElementById("loraRefresh"),
  loraSource: document.getElementById("loraSource"),
  loraSearch: document.getElementById("loraSearch"),
  loraSelectedSection: document.getElementById("loraSelectedSection"),
  loraSelected: document.getElementById("loraSelected"),
  loraSelectedCounter: document.getElementById("loraSelectedCounter"),
  clearLoras: document.getElementById("clearLoras"),
  loraList: document.getElementById("loraList"),
  loraMore: document.getElementById("loraMore"),
  loraManage: document.getElementById("loraManage"),
  loraSiteOpen: document.getElementById("loraSiteOpen"),
  modelSiteOpen: document.getElementById("modelSiteOpen"),
  modelSiteOverlay: document.getElementById("modelSiteOverlay"),
  modelDetailOverlay: document.getElementById("modelDetailOverlay"),
  modelDetailTitle: document.getElementById("modelDetailTitle"),
  modelDetailSubtitle: document.getElementById("modelDetailSubtitle"),
  modelDetailBody: document.getElementById("modelDetailBody"),
  modelDetailSource: document.getElementById("modelDetailSource"),
  modelDetailLink: document.getElementById("modelDetailLink"),
  modelDetailClose: document.getElementById("modelDetailClose"),
  modelSiteClose: document.getElementById("modelSiteClose"),
  modelSiteQuery: document.getElementById("modelSiteQuery"),
  modelSiteBase: document.getElementById("modelSiteBase"),
  modelSiteSort: document.getElementById("modelSiteSort"),
  modelSitePeriod: document.getElementById("modelSitePeriod"),
  modelSiteContent: document.getElementById("modelSiteContent"),
  modelSitePreview: document.getElementById("modelSitePreview"),
  modelSiteProxy: document.getElementById("modelSiteProxy"),
  modelSiteSearch: document.getElementById("modelSiteSearch"),
  modelSiteToken: document.getElementById("modelSiteToken"),
  modelSiteTokenToggle: document.getElementById("modelSiteTokenToggle"),
  modelSiteTokenClear: document.getElementById("modelSiteTokenClear"),
  modelSiteMirror: document.getElementById("modelSiteMirror"),
  modelSiteResults: document.getElementById("modelSiteResults"),
  modelSiteStatus: document.getElementById("modelSiteStatus"),
  modelSiteDownloads: document.getElementById("modelSiteDownloads"),
  modelSitePrev: document.getElementById("modelSitePrev"),
  modelSiteNext: document.getElementById("modelSiteNext"),
  modelSitePage: document.getElementById("modelSitePage"),
  modelSiteGo: document.getElementById("modelSiteGo"),
  loraSiteOverlay: document.getElementById("loraSiteOverlay"),
  loraSiteChannelHint: document.getElementById("loraSiteChannelHint"),
  loraSiteClose: document.getElementById("loraSiteClose"),
  loraSiteQuery: document.getElementById("loraSiteQuery"),
  loraSiteBase: document.getElementById("loraSiteBase"),
  loraSiteSort: document.getElementById("loraSiteSort"),
  loraSitePeriod: document.getElementById("loraSitePeriod"),
  loraSiteContent: document.getElementById("loraSiteContent"),
  loraSiteProxy: document.getElementById("loraSiteProxy"),
  loraSiteSearch: document.getElementById("loraSiteSearch"),
  loraSiteTokenDetails: document.getElementById("loraSiteTokenDetails"),
  loraSiteToken: document.getElementById("loraSiteToken"),
  loraSiteTokenToggle: document.getElementById("loraSiteTokenToggle"),
  loraSiteTokenClear: document.getElementById("loraSiteTokenClear"),
  loraSiteMirror: document.getElementById("loraSiteMirror"),
  loraSiteResults: document.getElementById("loraSiteResults"),
  loraSiteStatus: document.getElementById("loraSiteStatus"),
  loraSitePrev: document.getElementById("loraSitePrev"),
  loraSitePage: document.getElementById("loraSitePage"),
  loraSiteGo: document.getElementById("loraSiteGo"),
  loraSiteNext: document.getElementById("loraSiteNext"),
  loraSiteDownloads: document.getElementById("loraSiteDownloads"),

  footerStatus: document.getElementById("footerStatus"),
  footerDetail: document.getElementById("footerDetail"),
  backendInfo: document.getElementById("backendInfo"),
  memFill: document.getElementById("memFill"),
  memText: document.getElementById("memText"),
  gpuMetric: document.getElementById("gpuMetric"),
  vramDedicatedFill: document.getElementById("vramDedicatedFill"),
  vramSharedFill: document.getElementById("vramSharedFill"),
  vramText: document.getElementById("vramText"),
  vramSplit: document.getElementById("vramSplit"),
  cpuText: document.getElementById("cpuText"),

  engineDownloads: document.getElementById("engineDownloads"),
  engineRefresh: document.getElementById("engineRefresh"),
  engineCheck: document.getElementById("engineCheck"),
  engineList: document.getElementById("engineList"),

  maskOverlay: document.getElementById("maskOverlay"),
  maskClose: document.getElementById("maskClose"),
  maskApply: document.getElementById("maskApply"),
  maskErase: document.getElementById("maskErase"),
  maskClear: document.getElementById("maskClear"),
  maskCanvas: document.getElementById("maskCanvas"),
  maskImage: document.getElementById("maskImage"),
  maskBrushValue: document.getElementById("maskBrushValue"),
  brushSize: document.getElementById("brushSize"),

  viewerOverlay: document.getElementById("viewerOverlay"),
  viewerShell: document.getElementById("viewerShell"),
  viewerTitle: document.getElementById("viewerTitle"),
  viewerIndex: document.getElementById("viewerIndex"),
  viewerDetailsToggle: document.getElementById("viewerDetailsToggle"),
  viewerStage: document.getElementById("viewerStage"),
  viewerNsfw: document.getElementById("viewerNsfw"),
  viewerPrivate: document.getElementById("viewerPrivate"),
  viewerFacts: document.getElementById("viewerFacts"),
  viewerPrompt: document.getElementById("viewerPrompt"),
  viewerNegative: document.getElementById("viewerNegative"),
  viewerNegativeBlock: document.getElementById("viewerNegativeBlock"),
  viewerLoras: document.getElementById("viewerLoras"),
  viewerLorasBlock: document.getElementById("viewerLorasBlock"),
  viewerMeta: document.getElementById("viewerMeta"),
  viewerFavorite: document.getElementById("viewerFavorite"),
  viewerDownload: document.getElementById("viewerDownload"),
  viewerCopy: document.getElementById("viewerCopy"),
  viewerReference: document.getElementById("viewerReference"),
  viewerReplay: document.getElementById("viewerReplay"),
  viewerDelete: document.getElementById("viewerDelete"),
  viewerClose: document.getElementById("viewerClose"),

  toastStack: document.getElementById("toastStack"),
  cardMenu: document.getElementById("cardMenu"),
  referenceMenu: document.getElementById("referenceMenu"),
  loraSitePreview: document.getElementById("loraSitePreview"),
  loraDetailOverlay: document.getElementById("loraDetailOverlay"),
  loraDetailTitle: document.getElementById("loraDetailTitle"),
  loraDetailSubtitle: document.getElementById("loraDetailSubtitle"),
  loraDetailBody: document.getElementById("loraDetailBody"),
  loraDetailSource: document.getElementById("loraDetailSource"),
  loraDetailCopy: document.getElementById("loraDetailCopy"),
  loraDetailClose: document.getElementById("loraDetailClose"),
  privateOverlay: document.getElementById("privateOverlay"),
  privateTitle: document.getElementById("privateTitle"),
  privateHint: document.getElementById("privateHint"),
  privateForm: document.getElementById("privateForm"),
  privatePin: document.getElementById("privatePin"),
  privateConfirmField: document.getElementById("privateConfirmField"),
  privateConfirm: document.getElementById("privateConfirm"),
  privateError: document.getElementById("privateError"),
  privateSubmit: document.getElementById("privateSubmit"),
  privateCancel: document.getElementById("privateCancel"),
  privateClose: document.getElementById("privateClose"),
};

import { scopeStorageKey } from "./scope.js";

const STATUS_KEY = "igpu-draw-status";

export function setStatus(text, detail = "") {
  el.footerStatus.textContent = text;
  el.footerDetail.textContent = detail;
  try {
    localStorage.setItem(scopeStorageKey(STATUS_KEY), JSON.stringify({ text, detail, at: Date.now() }));
  } catch {
    // 本地存储不可用时只保留当前会话内的状态。
  }
}

export function readPersistedStatus() {
  try {
    const raw = localStorage.getItem(scopeStorageKey(STATUS_KEY));
    if (raw === null) {
      return null;
    }
    const value = JSON.parse(raw);
    if (value === null || typeof value !== "object" || typeof value.text !== "string") {
      return null;
    }
    return { text: value.text, detail: typeof value.detail === "string" ? value.detail : "" };
  } catch {
    return null;
  }
}

export function restoreStatus(value) {
  if (value === null || value === undefined || value.text === "" || value.text.startsWith("正在")) {
    return false;
  }
  el.footerStatus.textContent = value.text;
  el.footerDetail.textContent = value.detail;
  return true;
}

export function setService(online, text) {
  el.serviceStatus.classList.toggle("online", online);
  el.serviceStatus.classList.toggle("offline", !online);
  el.serviceText.textContent = text;
}

export function setBar(element, ratio) {
  const percent = Math.min(100, Math.max(0, ratio * 100));
  element.style.width = `${percent.toFixed(1)}%`;
  element.classList.toggle("warn", percent >= 80 && percent < 92);
  element.classList.toggle("danger", percent >= 92);
}

export function showNotice(text, kind = "info") {
  el.modelNotice.hidden = text === "";
  el.modelNotice.textContent = text;
  el.modelNotice.classList.toggle("warn", kind === "warn");
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(blob);
  });
}