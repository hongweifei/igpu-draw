// 模型站点：搜索 Civitai 模型，选择版本、文件、模型目录并下载。
//
// 下载进入统一下载管理器；令牌与 LoRA 站点共用本次浏览器会话，不写入磁盘。
// 模型只允许落入模型根目录的固定类别，下载完成后刷新模型清单。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { attachModelFile } from "../models/attach.js";
import { MODEL_CATEGORIES } from "../models/shared.js";
import { create } from "../core/ui.js";
import { submitDownloadRequest } from "../core/requests.js";

import {
  MIRROR_KEY,
  PREVIEW_KEY,
  PROXY_KEY,
  TOKEN_KEY,
  formatCount,
  formatSizeKB,
  readSession,
  showSiteSkeletons,
  clearSiteSkeletons,
  siteError,
  writeSession,
} from "./common.js";

const CONTENT_KEY = "igpu-draw-model-site-content";

let cards = [];
let currentPage = 1;
const pageCache = new Map();
let activeSearchKey = "";
let searchTicket = 0;
let polling = false;
let pollTimer = null;
let searchTimer = null;
let opened = false;
let tokenVisible = false;
let previewMode = "manual";
let roots = [];

function token() {
  return el.modelSiteToken.value.trim();
}

function saveToken() {
  writeSession(TOKEN_KEY, token());
}

function restorePreferences() {
  el.modelSiteToken.value = readSession(TOKEN_KEY) ?? "";
  el.modelSiteMirror.checked = readSession(MIRROR_KEY) === "true";
  el.modelSiteProxy.checked = readSession(PROXY_KEY) !== "false";
  const content = readSession(CONTENT_KEY);
  el.modelSiteContent.value = ["sfw", "all", "nsfw"].includes(content) ? content : "sfw";
  previewMode = readSession(PREVIEW_KEY) === "direct" ? "direct" : "manual";
  el.modelSitePreview.value = previewMode;
  el.modelSiteToken.type = tokenVisible ? "text" : "password";
  el.modelSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
  el.modelSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
}

function authHeaders() {
  const value = token();
  return value === "" ? {} : { Authorization: `Bearer ${value}` };
}

function selectedVersion(entry) {
  return entry.model.versions[entry.versionIndex] ?? entry.model.versions[0];
}

function selectedFile(entry) {
  const version = selectedVersion(entry);
  return version.files[entry.fileIndex] ?? version.files[0] ?? null;
}

function defaultRoot() {
  return roots.find((root) => root.id === "comfyui" && root.available)?.id
    ?? roots.find((root) => root.available)?.id
    ?? "workbench";
}

function defaultCategory(fileName) {
  return String(fileName).toLowerCase().endsWith(".gguf") ? "diffusion_models" : "checkpoints";
}

function setStatusText(text) {
  el.modelSiteStatus.textContent = text;
}

function scheduleSearch() {
  if (el.modelSiteOverlay.hidden) {
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void search(1, true);
  }, 250);
}

function showPreview(entry) {
  const model = entry.model;
  const preview = entry.refs.preview;
  preview.innerHTML = "";
  if (model.preview === null || model.preview === undefined) {
    preview.append(create("div", "site-preview-empty", "无预览"));
    return;
  }
  if (model.nsfw === true && previewMode !== "direct" && entry.revealed !== true) {
    const cover = create("div", "site-preview-cover");
    const button = create("button", "ghost tiny", "显示 NSFW 预览");
    button.type = "button";
    button.addEventListener("click", () => {
      entry.revealed = true;
      showPreview(entry);
    });
    cover.append(button);
    preview.append(cover);
    return;
  }
  const image = create("img");
  image.src = model.preview;
  image.alt = model.name;
  image.loading = "lazy";
  image.addEventListener("error", () => {
    if (
      model.previewFallback !== null
      && model.previewFallback !== undefined
      && !image.src.endsWith(model.previewFallback)
    ) {
      image.src = model.previewFallback;
      return;
    }
    image.replaceWith(create("div", "site-preview-empty", "没有预览"));
  });
  preview.append(image);
}

function renderDownload(entry) {
  const { button, attach, state, progress, fill } = entry.refs;
  const download = entry.download;
  const file = selectedFile(entry);
  const installed = file?.installed === true;
  progress.hidden = true;
  button.disabled = false;
  attach.hidden = true;
  attach.disabled = false;
  state.className = "site-download-state";
  if (download?.request === true) {
    button.textContent = "已提交申请";
    button.disabled = true;
    state.textContent = "等待管理员审批";
    return;
  }
  if (download === undefined) {
    button.textContent = isAdmin() ? "下载到本地" : "申请下载";
    state.textContent = isAdmin()
      ? (installed
        ? "模型目录中已有同名文件；下载会使用版本后缀，不覆盖原文件"
        : "选择模型目录和类别后下载")
      : "选择模型目录和类别后提交申请";
    return;
  }
  if (download.running) {
    button.textContent = "下载中";
    button.disabled = true;
    const total = Number(download.total) || 0;
    const received = Number(download.received) || 0;
    const percent = total > 0 ? Math.min(100, (received / total) * 100) : 0;
    progress.hidden = false;
    fill.style.width = `${percent.toFixed(1)}%`;
    state.textContent = `${download.phase}${total > 0 ? ` · ${percent.toFixed(1)}%` : ""}`;
    return;
  }
  if (download.done) {
    button.textContent = "已下载";
    button.disabled = true;
    state.classList.add("done");
    state.textContent = download.file === null ? "下载完成" : `已保存：${download.file}`;
    attach.hidden = download.file === null || entry.attached === true;
    return;
  }
  if (download.paused) {
    button.textContent = "继续下载";
    state.textContent = "已暂停，继续由下载管理器执行";
    return;
  }
  if (download.error !== null) {
    button.textContent = "重试下载";
    state.classList.add("error");
    state.textContent = download.error;
    return;
  }
  button.textContent = "下载到本地";
  state.textContent = download.phase;
}

function renderCard(entry) {
  const model = entry.model;
  const version = selectedVersion(entry);
  const file = selectedFile(entry);
  entry.refs.version.innerHTML = "";
  for (const [index, item] of model.versions.entries()) {
    const option = create("option", "", `${item.name === "" ? "未命名版本" : item.name}${item.baseModel === "" ? "" : ` · ${item.baseModel}`}`);
    option.value = String(index);
    entry.refs.version.append(option);
  }
  entry.refs.version.value = String(entry.versionIndex);
  entry.refs.file.innerHTML = "";
  for (const [index, item] of version.files.entries()) {
    const size = formatSizeKB(item.sizeKB);
    const option = create("option", "", `${item.name}${size === "" ? "" : ` · ${size}`}${item.installed ? " · 已有" : ""}`);
    option.value = String(index);
    entry.refs.file.append(option);
  }
  entry.refs.file.value = String(entry.fileIndex);
  if (entry.categoryTouched !== true) {
    entry.category = defaultCategory(file?.name ?? "");
    entry.refs.category.value = entry.category;
  }
  entry.refs.byline.textContent = [
    model.creator,
    model.type,
    model.downloads > 0 ? `${formatCount(model.downloads)} 次下载` : "",
    model.thumbs > 0 ? `${formatCount(model.thumbs)} 点赞` : "",
    model.nsfw ? "NSFW" : "",
  ].filter((value) => value !== "").join(" · ");
  entry.refs.description.textContent = model.description;
  entry.refs.description.hidden = model.description === "";
  entry.refs.license.textContent = model.licenseText === "" ? "授权信息未提供" : `授权 · ${model.licenseText}`;
  entry.refs.license.title = entry.refs.license.textContent;
  renderDownload(entry);
}

function buildCard(model) {
  const card = create("article", "site-card");
  const entry = {
    card,
    model,
    versionIndex: 0,
    fileIndex: 0,
    category: "checkpoints",
    categoryTouched: false,
    revealed: false,
    download: undefined,
    refs: {},
  };
  const preview = create("div", "site-preview");
  const body = create("div", "site-body");
  const titleRow = create("div", "site-title-row");
  const name = create("h4", "site-name");
  const link = create("a", "", model.name === "" ? `模型 ${model.id}` : model.name);
  link.href = model.pageUrl;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.addEventListener("click", (event) => {
    event.preventDefault();
    void openModelDetail(entry);
  });
  name.append(link);
  titleRow.append(name);
  body.append(titleRow);

  const byline = create("p", "site-byline");
  body.append(byline);
  const description = create("p", "site-words");
  const license = create("p", "site-license");
  body.append(description, license);

  const versionRow = create("div", "site-select-row");
  const version = create("select", "site-version");
  version.setAttribute("aria-label", "模型版本");
  const file = create("select", "site-file");
  file.setAttribute("aria-label", "模型文件");
  versionRow.append(version, file);
  body.append(versionRow);

  const targetRow = create("div", "site-target");
  const root = create("select");
  root.setAttribute("aria-label", "模型目录");
  for (const item of roots) {
    const option = create("option", "", `${item.label}${item.available ? "" : " · 未找到"}`);
    option.value = item.id;
    option.disabled = !item.available;
    root.append(option);
  }
  root.value = defaultRoot();
  const category = create("select");
  category.setAttribute("aria-label", "模型类别");
  for (const [value, label] of MODEL_CATEGORIES) {
    const option = create("option", "", label);
    option.value = value;
    category.append(option);
  }
  category.value = "checkpoints";
  targetRow.append(root, category);
  body.append(targetRow);

  const actions = create("div", "site-actions");
  const detailButton = create("button", "ghost tiny", "详情");
  detailButton.type = "button";
  detailButton.addEventListener("click", () => {
    void openModelDetail(entry);
  });
  const button = create("button", "primary small", "下载到本地");
  button.type = "button";
  const attach = create("button", "ghost tiny", "在 iGPU Draw 中使用");
  attach.type = "button";
  attach.hidden = true;
  const state = create("span", "site-download-state");
  const progress = create("div", "site-progress");
  const fill = create("span", "site-progress-fill");
  progress.append(fill);
  progress.hidden = true;
  actions.append(button, attach, detailButton, state);
  body.append(actions, progress);

  entry.refs = {
    preview,
    version,
    file,
    root,
    category,
    button,
    attach,
    state,
    progress,
    fill,
    byline,
    description,
    license,
  };

  const refresh = () => {
    entry.versionIndex = Number(version.value) || 0;
    entry.fileIndex = 0;
    renderCard(entry);
  };
  version.addEventListener("change", refresh);
  file.addEventListener("change", () => {
    entry.fileIndex = Number(file.value) || 0;
    renderCard(entry);
  });
  root.addEventListener("change", () => {
    entry.root = root.value;
  });
  category.addEventListener("change", () => {
    entry.categoryTouched = true;
    entry.category = category.value;
  });
  button.addEventListener("click", () => {
    void download(entry);
  });
  attach.addEventListener("click", () => {
    void attachDownload(entry, attach);
  });

  entry.root = root.value;
  showPreview(entry);
  card.append(preview, body);
  renderCard(entry);
  return entry;
}

function detailFact(label, value) {
  const row = create("div", "lora-detail-fact");
  row.append(create("dt", "", label), create("dd", "", String(value)));
  return row;
}

function renderDetail(entry, model) {
  el.modelDetailTitle.textContent = model.name === "" ? `模型 ${model.id}` : model.name;
  el.modelDetailSubtitle.textContent = [
    model.creator,
    model.type,
    model.nsfw ? "NSFW" : "SFW",
    model.downloads > 0 ? `${formatCount(model.downloads)} 次下载` : "",
    model.thumbs > 0 ? `${formatCount(model.thumbs)} 点赞` : "",
  ].filter((value) => value !== "").join(" · ");
  el.modelDetailSubtitle.hidden = el.modelDetailSubtitle.textContent === "";
  el.modelDetailSource.textContent = `模型编号 ${model.id}`;
  el.modelDetailLink.href = model.pageUrl;
  el.modelDetailBody.innerHTML = "";

  const overview = create("div", "site-detail-overview");
  const preview = create("div", "site-detail-preview");
  if (model.preview !== null && model.preview !== undefined && (model.nsfw !== true || previewMode === "direct" || entry.revealed === true)) {
    const image = create("img");
    image.src = model.preview;
    image.alt = model.name;
    image.addEventListener("error", () => {
      if (model.previewFallback !== null && model.previewFallback !== undefined && !image.src.endsWith(model.previewFallback)) {
        image.src = model.previewFallback;
        return;
      }
      image.replaceWith(create("span", "hint", "预览图加载失败"));
    });
    preview.append(image);
  } else {
    preview.append(create("span", "hint", model.nsfw === true && model.preview ? "NSFW 模型，预览在卡片中手动显示" : "没有预览图"));
  }

  const facts = create("dl", "lora-detail-facts");
  facts.append(detailFact("类型", model.type));
  facts.append(detailFact("作者", model.creator));
  facts.append(detailFact("下载量", model.downloads > 0 ? formatCount(model.downloads) : ""));
  facts.append(detailFact("点赞", model.thumbs > 0 ? formatCount(model.thumbs) : ""));
  facts.append(detailFact("基础模型", [...new Set(model.versions.map((version) => version.baseModel).filter((value) => value !== ""))].join(" / ")));
  facts.append(detailFact("授权", model.licenseText));
  overview.append(preview, facts);
  el.modelDetailBody.append(overview);

  if (model.tags.length > 0) {
    const tags = create("section", "lora-detail-section");
    tags.append(create("h4", "", "标签"));
    const list = create("div", "model-detail-tags");
    for (const tag of model.tags) {
      list.append(create("span", "resource-badge channel", tag));
    }
    tags.append(list);
    el.modelDetailBody.append(tags);
  }

  if (model.description !== "") {
    const description = create("section", "lora-detail-section");
    description.append(create("h4", "", "简介"));
    description.append(create("p", "model-detail-description", model.description));
    el.modelDetailBody.append(description);
  }

  const versions = create("section", "lora-detail-section");
  versions.append(create("h4", "", `版本与文件 · ${model.versions.length}`));
  const list = create("div", "model-detail-versions");
  for (const version of model.versions) {
    const block = create("div", "model-detail-version");
    const head = create("div", "model-detail-version-head");
    head.append(create("strong", "", version.name === "" ? "未命名版本" : version.name));
    if (version.baseModel !== "") {
      head.append(create("span", "hint", version.baseModel));
    }
    block.append(head);
    for (const file of version.files) {
      const row = create("div", "model-detail-file");
      const name = create("code", "resource-path", file.name);
      const meta = create("span", "hint", [
        formatSizeKB(file.sizeKB),
        file.installed ? "已有同名文件" : "",
      ].filter((value) => value !== "").join(" · "));
      row.append(name, meta);
      block.append(row);
    }
    list.append(block);
  }
  versions.append(list);
  el.modelDetailBody.append(versions);
  el.modelDetailBody.scrollTop = 0;
}

export async function openModelDetail(entry) {
  el.modelDetailOverlay.hidden = false;
  el.modelDetailTitle.textContent = entry.model.name;
  el.modelDetailSubtitle.textContent = "正在读取详情…";
  el.modelDetailSubtitle.hidden = false;
  el.modelDetailBody.innerHTML = "";
  el.modelDetailBody.append(create("p", "hint", "正在读取 Civitai 详情…"));
  el.modelDetailLink.removeAttribute("href");
  el.modelDetailClose.focus();
  if (entry.detail !== undefined) {
    renderDetail(entry, entry.detail);
    return;
  }
  try {
    const params = new URLSearchParams({
      id: String(entry.model.id),
      proxy: el.modelSiteProxy.checked ? "true" : "false",
      allowMirror: el.modelSiteMirror.checked ? "true" : "false",
    });
    const detail = await getJson(`/api/models/site/detail?${params.toString()}`, {
      headers: authHeaders(),
    });
    if (detail === null) {
      throw new Error("模型不存在");
    }
    entry.detail = detail;
    renderDetail(entry, detail);
  } catch (error) {
    el.modelDetailSubtitle.textContent = "详情读取失败";
    el.modelDetailBody.innerHTML = "";
    el.modelDetailBody.append(create("p", "site-download-state error", error.message));
  }
}

export function closeModelDetail() {
  el.modelDetailOverlay.hidden = true;
  el.modelDetailBody.innerHTML = "";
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

async function search(page = 1, reset = false) {
  const target = Math.max(1, Number(page) || 1);
  const key = searchKey();
  const resetting = reset || key !== activeSearchKey;
  if (resetting) {
    activeSearchKey = key;
    pageCache.clear();
    currentPage = 1;
    cards = [];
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
    roots = payload.roots;
    cards = payload.items.map(buildCard);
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
      cards = [];
      clearSiteSkeletons(el.modelSiteResults);
      el.modelSiteResults.innerHTML = "";
      el.modelSiteResults.append(siteError("搜索失败，请检查网络后重试。"));
    }
    updatePager();
  } finally {
    el.modelSiteSearch.disabled = false;
  }
}

async function attachDownload(entry, button) {
  const downloadState = entry.download;
  if (downloadState?.done !== true || downloadState.file === null) {
    return;
  }
  button.disabled = true;
  const fileName = downloadState.file.split("/").filter(Boolean).pop() ?? downloadState.file;
  const fallback = fileName.replace(/\.[^.]+$/, "");
  const label = downloadState.modelName ? downloadState.modelName : fallback;
  try {
    const result = await attachModelFile({
      root: downloadState.root ?? entry.root,
      path: downloadState.file,
      label,
      family: label,
    });
    if (result.opened !== true) {
      entry.attached = true;
      button.hidden = true;
    }
  } catch (error) {
    setStatusText(`接入失败：${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function download(entry) {
  if (entry.download?.paused === true && typeof entry.download.taskId === "string") {
    try {
      await postJson(`/api/downloads/${entry.download.taskId}/resume`, {});
      entry.download = { ...entry.download, paused: false, running: true, status: "queued", phase: "排队中" };
      renderDownload(entry);
      startPolling();
    } catch (error) {
      setStatusText(`继续下载失败：${error.message}`);
    }
    return;
  }
  const version = selectedVersion(entry);
  const file = selectedFile(entry);
  if (file === null) {
    setStatusText("该版本没有可下载文件");
    return;
  }
  const button = entry.refs.button;
  button.disabled = true;
  if (!isAdmin()) {
    try {
      await submitDownloadRequest({
        kind: "model",
        action: "model-site",
        payload: {
          versionId: version.id,
          fileName: file.name,
          root: entry.refs.root.value,
          category: entry.refs.category.value,
          allowMirror: false,
          modelName: entry.model.name,
          baseModel: version.baseModel,
        },
      });
      entry.download = { request: true, running: false, done: false, error: null, phase: "等待管理员审批" };
      entry.root = entry.refs.root.value;
      entry.category = entry.refs.category.value;
      renderDownload(entry);
      setStatusText(`下载申请已提交：${file.name}`);
    } catch (error) {
      button.disabled = false;
      setStatusText(error.message);
    }
    return;
  }
  try {
    const task = await postJson("/api/models/site/download", {
      versionId: version.id,
      fileName: file.name,
      root: entry.refs.root.value,
      category: entry.refs.category.value,
      token: token(),
      allowMirror: el.modelSiteMirror.checked,
      modelName: entry.model.name,
      baseModel: version.baseModel,
    });
    entry.download = task;
    entry.root = entry.refs.root.value;
    entry.category = entry.refs.category.value;
    renderDownload(entry);
    startPolling();
    setStatusText(`已加入下载管理器：${file.name}`);
  } catch (error) {
    button.disabled = false;
    setStatusText(`下载失败：${error.message}`);
  }
}

function applyDownloads(tasks) {
  const byKey = new Map(tasks.map((task) => [task.siteKey, task]));
  for (const entry of cards) {
    if (entry.download === undefined) {
      continue;
    }
    const updated = byKey.get(entry.download.siteKey);
    if (updated !== undefined) {
      if (entry.download.done !== true && updated.done === true) {
        document.dispatchEvent(new CustomEvent("model-files-changed"));
      }
      entry.download = updated;
      renderDownload(entry);
    }
  }
}

async function poll() {
  if (!isAdmin()) {
    return;
  }
  if (polling) {
    schedulePoll();
    return;
  }
  polling = true;
  try {
    const payload = await getJson("/api/models/site/downloads");
    applyDownloads(Array.isArray(payload) ? payload : []);
  } catch (error) {
    setStatusText(`下载状态读取失败：${error.message}`);
  } finally {
    polling = false;
    schedulePoll();
  }
}

function activeDownloads() {
  return cards.some((entry) => entry.download?.running === true);
}

function schedulePoll() {
  clearTimeout(pollTimer);
  pollTimer = null;
  if (!opened || !activeDownloads()) {
    return;
  }
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 1000);
}

function startPolling() {
  if (!isAdmin() || !opened) {
    return;
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 400);
}

export function openModelSite() {
  opened = true;
  el.modelSiteOverlay.hidden = false;
  restorePreferences();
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
  opened = false;
  el.modelSiteOverlay.hidden = true;
  clearTimeout(searchTimer);
  searchTimer = null;
  clearTimeout(pollTimer);
  pollTimer = null;
  el.modelSiteOpen.focus();
}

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
  el.modelSiteMirror.addEventListener("change", () => {
    writeSession(MIRROR_KEY, el.modelSiteMirror.checked ? "true" : "false");
  });
  el.modelSiteProxy.addEventListener("change", () => {
    writeSession(PROXY_KEY, el.modelSiteProxy.checked ? "true" : "false");
    void search(1, true);
  });
  for (const control of [el.modelSiteBase, el.modelSiteSort, el.modelSitePeriod]) {
    control.addEventListener("change", scheduleSearch);
  }
  el.modelSiteContent.addEventListener("change", () => {
    writeSession(CONTENT_KEY, el.modelSiteContent.value);
    void search(1, true);
  });
  el.modelSitePreview.addEventListener("change", () => {
    previewMode = el.modelSitePreview.value === "direct" ? "direct" : "manual";
    writeSession(PREVIEW_KEY, previewMode);
    for (const entry of cards) {
      showPreview(entry);
    }
  });
  el.modelSiteTokenToggle.addEventListener("click", () => {
    tokenVisible = !tokenVisible;
    el.modelSiteToken.type = tokenVisible ? "text" : "password";
    el.modelSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
    el.modelSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
  });
  el.modelSiteTokenClear.addEventListener("click", () => {
    el.modelSiteToken.value = "";
    writeSession(TOKEN_KEY, null);
    el.modelSiteToken.focus();
  });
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
