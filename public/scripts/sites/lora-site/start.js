// LoRA 站点弹窗的事件绑定与初始化。
import { el } from "../../core/dom.js";
import { closeLoraSite, openLoraSite, viewDownload } from "./lifecycle.js";
import {
  cancelSearch,
  currentPage,
  goToPage,
  loadPage,
  scheduleSearch,
  searchNow,
} from "./paging.js";
import {
  clearToken,
  restorePreferences,
  restoreToken,
  saveContent,
  saveMirror,
  savePreviewMode,
  saveProxy,
  saveToken,
  toggleToken,
} from "./prefs.js";
import { applyPreview } from "./render.js";
import { cards } from "./state.js";

export function startLoraSite() {
  restoreToken();
  restorePreferences();
  el.loraSiteOpen.addEventListener("click", openLoraSite);
  el.loraSiteClose.addEventListener("click", closeLoraSite);
  el.loraSiteOverlay.addEventListener("click", (event) => {
    if (event.target === el.loraSiteOverlay) {
      closeLoraSite();
    }
  });
  el.loraSiteSearch.addEventListener("click", searchNow);
  el.loraSiteQuery.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchNow();
    }
  });
  for (const control of [el.loraSiteBase, el.loraSiteSort, el.loraSitePeriod]) {
    control.addEventListener("change", () => {
      scheduleSearch();
    });
  }
  el.loraSiteContent.addEventListener("change", () => {
    saveContent();
    scheduleSearch();
  });
  el.loraSiteProxy.addEventListener("change", () => {
    saveProxy();
    scheduleSearch();
  });
  el.loraSitePreview.addEventListener("change", () => {
    savePreviewMode();
    for (const entry of cards) {
      applyPreview(entry);
    }
  });
  document.addEventListener("lora-site-view-download", (event) => {
    void viewDownload(event.detail);
  });
  el.loraSitePrev.addEventListener("click", () => {
    cancelSearch();
    void loadPage(currentPage - 1);
  });
  el.loraSiteNext.addEventListener("click", () => {
    cancelSearch();
    void loadPage(currentPage + 1);
  });
  el.loraSiteGo.addEventListener("click", goToPage);
  el.loraSitePage.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      goToPage();
    }
  });
  el.loraSiteDownloads.addEventListener("click", () => {
    closeLoraSite();
    document.dispatchEvent(new CustomEvent("open-downloads"));
  });
  el.loraSiteToken.addEventListener("change", saveToken);
  el.loraSiteTokenToggle.addEventListener("click", toggleToken);
  el.loraSiteTokenClear.addEventListener("click", clearToken);
  el.loraSiteMirror.addEventListener("change", saveMirror);
}
