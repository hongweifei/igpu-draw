// 模型站点弹窗的打开与关闭。
import { el } from "../../core/dom.js";
import { showPreview } from "./cards.js";
import { startPolling, stopPolling } from "./downloads.js";
import { restorePreferences } from "./prefs.js";
import { cancelSearch, search } from "./search.js";
import { cards, setOpened } from "./state.js";

export function openModelSite() {

  setOpened(true);

  el.modelSiteOverlay.hidden = false;
  restorePreferences({ includeToken: true });
  for (const entry of cards) {
    showPreview(entry);
  }
  el.modelSiteQuery.focus();
  if (cards.length === 0) {
    void search(1, true);
  } else {
    startPolling();
  }
}

export function closeModelSite() {
  if (el.modelSiteOverlay.hidden) {
    return;
  }
  setOpened(false);
  el.modelSiteOverlay.hidden = true;
  cancelSearch();
  stopPolling();
  el.modelSiteOpen.focus();

}
