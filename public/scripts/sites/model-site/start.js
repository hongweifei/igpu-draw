// 模型站点弹窗的事件绑定与初始化。
import { el } from "../../core/dom.js";
import { showPreview } from "./cards.js";
import { closeModelDetail } from "./detail.js";
import { closeModelSite, openModelSite } from "./lifecycle.js";
import {
  clearToken,
  saveContent,
  saveMirror,
  savePreviewMode,
  saveProxy,
  saveToken,
  toggleToken,
} from "./prefs.js";
import { currentPage, scheduleSearch, search } from "./search.js";
import { cards } from "./state.js";

export function startModelSite() {

  el.modelSiteOpen.addEventListener("click", openModelSite);
  document.addEventListener("open-model-site", openModelSite);
  el.modelSiteClose.addEventListener("click", closeModelSite);
  el.modelDetailClose.addEventListener("click", closeModelDetail);
  el.modelDetailOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelDetailOverlay) {
      closeModelDetail();
    }
  });
  el.modelSiteOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelSiteOverlay) {
      closeModelSite();
    }
  });
  el.modelSiteSearch.addEventListener("click", () => {
    void search(1, true);
  });
  el.modelSiteQuery.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void search(1, true);
    }
  });
  el.modelSitePrev.addEventListener("click", () => {
    if (currentPage > 1) {
      void search(currentPage - 1);
    }
  });
  el.modelSiteNext.addEventListener("click", () => {
    void search(currentPage + 1);
  });
  el.modelSiteGo.addEventListener("click", () => {
    const page = Math.max(1, Number(el.modelSitePage.value) || 1);
    void search(page);
  });
  el.modelSitePage.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      el.modelSiteGo.click();
    }
  });
  el.modelSiteDownloads.addEventListener("click", () => {
    closeModelSite();
    document.dispatchEvent(new CustomEvent("open-downloads"));
  });
  el.modelSiteToken.addEventListener("input", saveToken);
  el.modelSiteMirror.addEventListener("change", saveMirror);
  el.modelSiteProxy.addEventListener("change", () => {
    saveProxy();
    void search(1, true);
  });

  for (const control of [el.modelSiteBase, el.modelSiteSort, el.modelSitePeriod]) {
    control.addEventListener("change", scheduleSearch);
  }
  el.modelSiteContent.addEventListener("change", () => {
    saveContent();
    void search(1, true);
  });
  el.modelSitePreview.addEventListener("change", () => {
    savePreviewMode();
    for (const entry of cards) {
      showPreview(entry);
    }
  });
  el.modelSiteTokenToggle.addEventListener("click", toggleToken);
  el.modelSiteTokenClear.addEventListener("click", clearToken);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (!el.modelDetailOverlay.hidden) {
      closeModelDetail();
      return;
    }
    if (!el.modelSiteOverlay.hidden) {
      closeModelSite();
    }
  });
}
