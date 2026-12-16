// 模型站点搜索、分页请求与结果渲染。
import { getJson } from "../../core/api.js";
import { el } from "../../core/dom.js";
import { create } from "../../core/ui.js";
import { clearSiteSkeletons, showSiteSkeletons, siteError } from "../common.js";
import { buildCard } from "./cards.js";
import { startPolling } from "./downloads.js";
import { authHeaders } from "./prefs.js";
import { setStatusText } from "./selection.js";
import { cards, setRoots } from "./state.js";

export let currentPage = 1;

const pageCache = new Map();
let activeSearchKey = "";
let searchTicket = 0;
let searchTimer = null;

export function cancelSearch() {
  clearTimeout(searchTimer);
  searchTimer = null;
}
export function scheduleSearch() {

  if (el.modelSiteOverlay.hidden) {
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void search(1, true);
  }, 250);
}
function renderResults() {
  clearSiteSkeletons(el.modelSiteResults);
  el.modelSiteResults.innerHTML = "";
  if (cards.length === 0) {
    el.modelSiteResults.append(create("p", "site-empty", "没有找到可下载的模型。"));
    return;
  }
  for (const entry of cards) {
    el.modelSiteResults.append(entry.card);
  }
}

function searchKey() {
  return [
    el.modelSiteQuery.value.trim(),
    el.modelSiteBase.value,
    el.modelSiteSort.value,
    el.modelSitePeriod.value,
    el.modelSiteContent.value,
    el.modelSiteProxy.checked ? "1" : "0",
  ].join("\u0001");
}

async function fetchPage(cursor, page = 1) {
  const params = new URLSearchParams({
    query: el.modelSiteQuery.value.trim(),
    baseModel: el.modelSiteBase.value,
    sort: el.modelSiteSort.value,
    period: el.modelSitePeriod.value,
    content: el.modelSiteContent.value,
    proxy: el.modelSiteProxy.checked ? "true" : "false",
    allowMirror: el.modelSiteMirror.checked ? "true" : "false",
    page: String(page),
  });
  if (cursor !== null && cursor !== "") {
    params.set("cursor", cursor);
  }
  const payload = await getJson(`/api/models/site/search?${params.toString()}`, {
    headers: authHeaders(),
  });
  return {
    items: Array.isArray(payload.items) ? payload.items : [],
    nextCursor: typeof payload.nextCursor === "string" ? payload.nextCursor : null,
    roots: Array.isArray(payload.roots) ? payload.roots : [],
  };
}

function updatePager() {
  const payload = pageCache.get(currentPage);
  el.modelSitePrev.disabled = currentPage <= 1;
  el.modelSiteNext.disabled = payload === undefined || payload.nextCursor === null;
  el.modelSitePage.value = String(currentPage);
}

export async function search(page = 1, reset = false) {

  const target = Math.max(1, Number(page) || 1);
  const key = searchKey();
  const resetting = reset || key !== activeSearchKey;
  if (resetting) {
    activeSearchKey = key;
    pageCache.clear();
    currentPage = 1;
    cards.length = 0;
    showSiteSkeletons(el.modelSiteResults);

    if (target !== 1) {
      page = 1;
    }
  }
  const ticket = ++searchTicket;
  el.modelSiteSearch.disabled = true;
  el.modelSitePrev.disabled = true;
  el.modelSiteNext.disabled = true;
  setStatusText(resetting ? "正在搜索模型…" : `正在读取第 ${page} 页…`);
  try {
    let payload = null;
    let cursor = null;
    for (let index = 1; index <= page; index += 1) {
      const cached = pageCache.get(index);
      if (cached !== undefined) {
        payload = cached;
        cursor = cached.nextCursor;
      } else {
        payload = await fetchPage(cursor);
        if (ticket !== searchTicket) {
          return;
        }
        pageCache.set(index, payload);
        cursor = payload.nextCursor;
      }
      if (index === page) {
        break;
      }
      if (cursor === null) {
        throw new Error(`没有第 ${page} 页`);
      }
    }
    if (ticket !== searchTicket || payload === null) {
      return;
    }
    setRoots(payload.roots);
    cards.splice(0, cards.length, ...payload.items.map(buildCard));

    currentPage = page;
    updatePager();
    renderResults();
    setStatusText(
      cards.length === 0
        ? "没有找到可下载的模型"
        : `第 ${page} 页 · 本页 ${cards.length} 个 · ${payload.nextCursor === null ? "已到最后一页" : "还有下一页"}`,
    );
    if (cards.some((entry) => entry.download?.running === true)) {
      startPolling();
    }
  } catch (error) {
    if (ticket !== searchTicket) {
      return;
    }
    setStatusText(`搜索失败：${error.message}`);
    if (resetting) {
      cards.length = 0;
      clearSiteSkeletons(el.modelSiteResults);

      el.modelSiteResults.innerHTML = "";
      el.modelSiteResults.append(siteError("搜索失败，请检查网络后重试。"));
    }
    updatePager();
  } finally {
    el.modelSiteSearch.disabled = false;
  }
}
