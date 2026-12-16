// LoRA 站点搜索、分页请求与页码控制。
import { getJson } from "../../core/api.js";
import { el } from "../../core/dom.js";
import { state } from "../../core/store.js";
import { create } from "../../core/ui.js";
import { clearSiteSkeletons, showSiteSkeletons, siteError } from "../common.js";
import { createCard } from "./card.js";
import { poll } from "./downloads.js";
import { cards } from "./state.js";

export let currentPage = 1;

let activeSearchKey = "";
const pageCache = new Map();
export let searching = false;
let searchTicket = 0;
let searchAbort = null;
let searchTimer = null;

export function cancelSearch() {
  clearTimeout(searchTimer);
  searchTimer = null;
}

export function abortSearch() {
  searchAbort?.abort();
}

function appendEmpty(text) {
  el.loraSiteResults.append(create("p", "site-empty", text));
}
function searchParameters(cursor) {
  const params = new URLSearchParams({
    query: el.loraSiteQuery.value.trim(),
    sort: el.loraSiteSort.value,
    period: el.loraSitePeriod.value,
    content: el.loraSiteContent.value,
    proxy: el.loraSiteProxy.checked ? "true" : "false",
  });
  if (el.loraSiteBase.value !== "") {
    params.set("baseModels", el.loraSiteBase.value);
  }
  if (state.loraChannel === "npu" && state.loraModel !== "") {
    params.set("vigenflowModel", state.loraModel);
  }
  if (cursor !== null) {
    params.set("cursor", cursor);
  }
  return params;
}

async function requestPage(cursor, signal) {
  const response = await getJson(`/api/loras/site/search?${searchParameters(cursor).toString()}`, { signal });
  return {
    items: Array.isArray(response.items) ? response.items : [],
    nextCursor: typeof response.nextCursor === "string" ? response.nextCursor : null,
  };
}

function updatePager() {
  const payload = pageCache.get(currentPage);
  el.loraSitePrev.disabled = searching || currentPage <= 1;
  el.loraSiteNext.disabled = searching || payload === undefined || payload.nextCursor === null;
  el.loraSitePage.value = String(currentPage);
}

function currentSearchKey() {
  return [
    el.loraSiteQuery.value.trim(),
    el.loraSiteSort.value,
    el.loraSitePeriod.value,
    el.loraSiteContent.value,
    el.loraSiteBase.value,
    el.loraSiteProxy.checked ? "1" : "0",
    state.loraChannel,
    state.loraModel,
  ].join("\u0001");
}

export async function loadPage(page, reset = false) {
  const target = Number(page);
  if (!Number.isInteger(target) || target < 1) {
    el.loraSitePage.value = String(currentPage);
    return;
  }

  const ticket = ++searchTicket;
  searchAbort?.abort();
  const controller = new AbortController();
  searchAbort = controller;

  const key = currentSearchKey();
  const changed = key !== activeSearchKey;
  if (reset || changed) {
    activeSearchKey = key;
    pageCache.clear();
    currentPage = 1;
    cards.length = 0;
    showSiteSkeletons(el.loraSiteResults);
    el.loraSitePage.value = "1";
  }
  const resetting = reset || changed;

  searching = true;
  el.loraSiteSearch.disabled = true;
  el.loraSitePrev.disabled = true;
  el.loraSiteNext.disabled = true;
  el.loraSiteGo.disabled = true;
  el.loraSiteStatus.textContent = resetting ? "正在搜索…" : `正在读取第 ${target} 页…`;

  try {
    let payload = pageCache.get(target);
    if (payload === undefined) {
      let cursor = null;
      for (let current = 1; current <= target; current += 1) {
        const cached = pageCache.get(current);
        if (cached !== undefined) {
          if (current === target) {
            payload = cached;
            break;
          }
          if (cached.nextCursor === null) {
            throw new Error(`没有第 ${target} 页`);
          }
          cursor = cached.nextCursor;
          continue;
        }
        if (!(resetting && current === 1)) {
          el.loraSiteStatus.textContent = `正在读取第 ${current} 页…`;
        }
        const data = await requestPage(cursor, controller.signal);
        if (ticket !== searchTicket) {
          return;
        }
        pageCache.set(current, data);
        if (current === target) {
          payload = data;
          break;
        }
        if (data.nextCursor === null) {
          throw new Error(`没有第 ${target} 页`);
        }
        cursor = data.nextCursor;
      }
    }
    if (payload === undefined) {
      throw new Error(`没有第 ${target} 页`);
    }
    if (ticket !== searchTicket) {
      return;
    }

    currentPage = target;
    cards.length = 0;
    clearSiteSkeletons(el.loraSiteResults);
    el.loraSiteResults.innerHTML = "";
    for (const model of payload.items) {
      el.loraSiteResults.append(createCard(model));
    }
    if (payload.items.length === 0) {
      appendEmpty(target === 1 ? "没有找到匹配的 LoRA。" : "这一页没有结果。");
    }
    el.loraSiteStatus.textContent =
      `第 ${target} 页 · 本页 ${payload.items.length} 个` +
      (payload.nextCursor === null ? "" : " · 还有下一页");
    updatePager();
    void poll();
  } catch (error) {
    if (controller.signal.aborted || ticket !== searchTicket) {
      return;
    }
    el.loraSiteStatus.textContent = `搜索失败：${error.message}`;
    el.loraSitePage.value = String(currentPage);
    if (resetting && cards.length === 0) {
      clearSiteSkeletons(el.loraSiteResults);
      el.loraSiteResults.innerHTML = "";
      el.loraSiteResults.append(siteError("搜索失败，请检查网络后重试。"));
    }
  } finally {
    if (ticket === searchTicket) {
      searching = false;
      el.loraSiteSearch.disabled = false;
      el.loraSiteGo.disabled = false;
      updatePager();
    }
  }
}

export function goToPage() {
  clearTimeout(searchTimer);
  searchTimer = null;
  const page = Number(el.loraSitePage.value);
  if (!Number.isInteger(page) || page < 1) {
    el.loraSitePage.value = String(currentPage);
    el.loraSiteStatus.textContent = "请输入有效的页码";
    return;
  }
  void loadPage(page);
}

export function scheduleSearch() {
  if (el.loraSiteOverlay.hidden) {
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void loadPage(1, true);
  }, 250);
}

export function searchNow() {
  clearTimeout(searchTimer);
  searchTimer = null;
  void loadPage(1, true);
}
