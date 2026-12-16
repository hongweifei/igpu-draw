// LoRA 站点弹窗开关与已下载文件定位。
import { el, setStatus } from "../../core/dom.js";
import { revealTab } from "../../core/layout.js";
import { state } from "../../core/store.js";
import { refreshLoras } from "../../generation/catalog/sync.js";
import { locateLora } from "../../loras/load.js";
import { poll } from "./downloads.js";
import { abortSearch, cancelSearch, searchNow, searching } from "./paging.js";
import { restorePreferences, restoreToken } from "./prefs.js";
import { applyPreview } from "./render.js";
import { cards } from "./state.js";

export async function viewDownload(entry) {
  const file = entry.state?.file;
  if (!file) {
    return;
  }
  closeLoraSite();
  revealTab("loras");
  setStatus("正在定位 LoRA", file);
  await refreshLoras();
  if (await locateLora(file)) {
    setStatus("已定位 LoRA", file);
  } else {
    setStatus("LoRA 已下载", "当前通道清单中没有这个文件，请刷新引擎后重试");
  }
}

export function openLoraSite() {
  el.loraSiteOverlay.hidden = false;
  restoreToken();
  restorePreferences();
  if (state.loraChannel === "npu") {
    el.loraSiteChannelHint.hidden = false;
    el.loraSiteChannelHint.textContent =
      "当前通道 VigenFlow：权重齐全的清单版本直接复用；清单条目缺权重时可以下载补齐；新的兼容版本注册到清单；不兼容版本只保存到本地 loras/civitai。";
  } else {
    el.loraSiteChannelHint.hidden = true;
  }
  for (const entry of cards) {
    applyPreview(entry);
  }
  el.loraSiteQuery.focus();
  if (cards.length === 0 && !searching) {
    searchNow();
    return;
  }
  void poll();
}

export function closeLoraSite() {
  if (el.loraSiteOverlay.hidden) {
    return;
  }
  cancelSearch();
  abortSearch();

  el.loraSiteOverlay.hidden = true;
  el.loraSiteOpen.focus();
  void poll();
}
