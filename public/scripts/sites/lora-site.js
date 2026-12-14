// LoRA 站点：搜索 Civitai、选择版本与文件、下载并定位到当前通道的清单。
//
// 搜索结果由服务端整理，预览图可以经代理加载；密钥只保存在本次浏览器会话。
// 下载进度由服务端执行并轮询，完成后刷新当前通道的 LoRA 清单，关闭弹窗后
// 仍继续轮询并在状态栏通知结果。兼容当前模型的 VigenFlow 下载会注册到
// 对应模型的清单；ComfyUI 的清单可能延迟，刷新会重试并给出提示。

import { getJson, postJson } from "../core/api.js";
import { delay } from "../core/async.js";
import { refreshLoras } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { revealTab } from "../core/layout.js";
import { fileKey, locateLora } from "../loras/index.js";
import { openLoraDetail } from "./lora-detail.js";
import { currentPreset, state } from "../core/store.js";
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

const CONTENT_KEY = "igpu-draw-civitai-content";

let currentPage = 1;
let activeSearchKey = "";
const pageCache = new Map();
let searching = false;
let searchTicket = 0;
let searchAbort = null;
let searchTimer = null;
let pollTimer = null;
let pollBusy = false;
let stateEpoch = 0;
let refreshChain = Promise.resolve();
let tokenVisible = false;
let previewMode = "manual";

const cards = [];
const downloads = new Map();

function compatible(version) {
  const bases = currentPreset()?.siteBaseModels ?? [];
  return bases.length === 0 || bases.includes(version.baseModel);
}

function versionLabel(version) {
  const name = version.name === "" ? "未命名版本" : version.name;
  const base = version.baseModel === "" ? "" : ` · ${version.baseModel}`;
  const compat = compatible(version) ? "" : " · 不兼容";
  const managed =
    state.loraChannel === "npu" && version.vigenflowManaged === true
      ? " · VigenFlow 已有"
      : state.loraChannel === "npu" && version.vigenflowMissing === true
        ? " · VigenFlow 缺权重"
        : "";
  return `${name}${base}${compat}${managed}`;
}

function saveToken() {
  writeSession(TOKEN_KEY, el.loraSiteToken.value.trim());
}

function restoreToken() {
  const token = readSession(TOKEN_KEY);
  el.loraSiteToken.value = token ?? "";
}

function clearToken() {
  el.loraSiteToken.value = "";
  writeSession(TOKEN_KEY, null);
  tokenVisible = false;
  el.loraSiteToken.type = "password";
  el.loraSiteTokenToggle.textContent = "显示";
  el.loraSiteTokenToggle.setAttribute("aria-pressed", "false");
  el.loraSiteToken.focus();
}

function toggleToken() {
  tokenVisible = !tokenVisible;
  el.loraSiteToken.type = tokenVisible ? "text" : "password";
  el.loraSiteTokenToggle.textContent = tokenVisible ? "隐藏" : "显示";
  el.loraSiteTokenToggle.setAttribute("aria-pressed", String(tokenVisible));
}

function restorePreferences() {
  el.loraSiteMirror.checked = readSession(MIRROR_KEY) === "true";
  const proxy = readSession(PROXY_KEY);
  el.loraSiteProxy.checked = proxy === null ? true : proxy === "true";
  const content = readSession(CONTENT_KEY);
  el.loraSiteContent.value = ["sfw", "all", "nsfw"].includes(content) ? content : "sfw";
  previewMode = readSession(PREVIEW_KEY) === "direct" ? "direct" : "manual";
  el.loraSitePreview.value = previewMode;
}

function saveMirror() {
  writeSession(MIRROR_KEY, el.loraSiteMirror.checked ? "true" : "false");
}

function saveProxy() {
  writeSession(PROXY_KEY, el.loraSiteProxy.checked ? "true" : "false");
}

function saveContent() {
  writeSession(CONTENT_KEY, el.loraSiteContent.value);
}

function savePreviewMode() {
  previewMode = el.loraSitePreview.value === "direct" ? "direct" : "manual";
  writeSession(PREVIEW_KEY, previewMode);
  for (const entry of cards) {
    applyPreview(entry);
  }
}

function selectedFile(entry) {
  const files = entry.version.files ?? [];
  return files.find((file) => file.name === entry.fileSelect.value) ?? files.find((file) => file.primary) ?? files[0] ?? null;
}

function downloadKey(entry) {
  return entry.file === null ? String(entry.version.id) : `${entry.version.id}:${entry.file.name}`;
}

function installedState(entry) {
  if (entry.file?.installed) {
    return {
      id: downloadKey(entry),
      versionId: entry.version.id,
      fileName: entry.file.name,
      running: false,
      done: true,
      phase: "已存在",
      received: 0,
      total: 0,
      error: null,
      file: entry.file.file,
      registered: false,
      warning: null,
    };
  }
  if ((entry.version.files ?? []).length === 0 && entry.version.installed === true && entry.version.installedFile) {
    return {
      id: downloadKey(entry),
      versionId: entry.version.id,
      fileName: "",
      running: false,
      done: true,
      phase: "已存在",
      received: 0,
      total: 0,
      error: null,
      file: entry.version.installedFile,
      registered: false,
      warning: null,
    };
  }
  return null;
}

function stateFor(entry) {
  return downloads.get(downloadKey(entry)) ?? installedState(entry);
}

function setPreview(entry, url, fallback) {
  const ticket = ++entry.imageTicket;
  if (url === null || url === undefined || url === "") {
    entry.img.hidden = true;
    entry.placeholder.hidden = false;
    return;
  }
  let triedFallback = false;
  entry.img.hidden = false;
  entry.placeholder.hidden = true;
  entry.img.onload = () => {
    if (ticket !== entry.imageTicket) {
      return;
    }
    entry.img.hidden = false;
    entry.placeholder.hidden = true;
  };
  entry.img.onerror = () => {
    if (ticket !== entry.imageTicket) {
      return;
    }
    if (!triedFallback && fallback) {
      triedFallback = true;
      entry.img.src = fallback;
      return;
    }
    entry.img.hidden = true;
    entry.placeholder.hidden = false;
  };
  entry.img.src = url;
}

function applyPreview(entry) {
  const version = entry.version;
  const url = version.preview ?? entry.model.preview;
  const fallback = version.previewFallback ?? entry.model.previewFallback;
  if (entry.model.nsfw === true && previewMode === "manual" && entry.revealed !== true) {
    const hasPreview = url !== null && url !== undefined && url !== "";
    entry.cover.hidden = !hasPreview;
    entry.img.hidden = true;
    entry.placeholder.textContent = "没有预览";
    entry.placeholder.hidden = hasPreview;
    return;
  }
  entry.cover.hidden = true;
  if (url === null || url === undefined || url === "") {
    entry.img.hidden = true;
    entry.placeholder.textContent = "没有预览";
    entry.placeholder.hidden = false;
    return;
  }
  setPreview(entry, url, fallback);
}

function renderDownload(entry, downloadState) {
  entry.state = downloadState;
  entry.status.classList.remove("error", "done");
  entry.status.title = "";
  entry.button.title = "";
  entry.viewButton.hidden = true;
  entry.registerButton.hidden = true;
  entry.registerButton.disabled = false;
  const managed = state.loraChannel === "npu" && entry.version.vigenflowManaged === true;
  const missing = state.loraChannel === "npu" && entry.version.vigenflowMissing === true;

  if (downloadState?.request === true) {
    entry.button.disabled = true;
    entry.button.textContent = "已提交申请";
    entry.status.textContent = "等待管理员审批";
    entry.progress.hidden = true;
    return;
  }

  if (downloadState?.paused === true) {
    entry.button.disabled = true;
    entry.button.textContent = "已暂停";
    entry.progress.hidden = false;
    const percent =
      downloadState.total > 0 ? Math.min(100, Math.floor((downloadState.received / downloadState.total) * 100)) : null;
    entry.progressFill.style.width = percent === null ? "35%" : `${percent}%`;
    entry.status.textContent = `${downloadState.phase} · 请在下载管理器继续`;
    return;
  }

  if (downloadState?.cancelled === true) {
    if (managed) {
      entry.button.disabled = true;
      entry.button.textContent = "VigenFlow 已有";
      entry.progress.hidden = true;
      entry.status.textContent = "已在 VigenFlow 清单中";
      return;
    }
    entry.button.disabled = false;
    entry.button.textContent = "重新下载";
    entry.progress.hidden = true;
    entry.status.textContent = "已取消";
    return;
  }

  if (downloadState?.running === true) {
    entry.button.disabled = true;
    entry.button.textContent = "下载中";
    entry.progress.hidden = false;
    const percent =
      downloadState.total > 0 ? Math.min(100, Math.floor((downloadState.received / downloadState.total) * 100)) : null;
    entry.progressFill.style.width = percent === null ? "35%" : `${percent}%`;
    if (percent === null) {
      const amount = formatSizeKB(downloadState.received / 1024);
      entry.status.textContent = `${downloadState.phase}${amount === "" ? "" : ` · ${amount}`}`;
    } else {
      entry.status.textContent = `${downloadState.phase} · ${percent}%`;
    }
    return;
  }

  if (downloadState?.done === true) {
    if (downloadState.file) {
      entry.version.installed = true;
      entry.version.installedFile = downloadState.file;
      if (entry.file !== null && downloadState.fileName === entry.file.name) {
        entry.file.installed = true;
        entry.file.file = downloadState.file;
      }
    }
    entry.button.disabled = true;
    entry.button.textContent = "已下载";
    entry.progress.hidden = true;
    entry.viewButton.hidden = downloadState.file === null;
    entry.registerButton.hidden = !(
      state.loraChannel === "npu" &&
      compatible(entry.version) &&
      downloadState.registered !== true &&
      downloadState.file !== null &&
      !managed
    );
    entry.status.classList.add("done");
    const placement =
      downloadState.registered && state.loraChannel === "npu"
        ? "已注册到 VigenFlow"
        : managed
          ? "已写入本地；VigenFlow 已有"
          : missing
            ? "已写入本地；VigenFlow 缺权重"
            : `已写入 ${downloadState.file ?? "loras/civitai"}`;
    entry.status.textContent = downloadState.warning ? `${placement}；${downloadState.warning}` : placement;
    entry.status.title = entry.status.textContent;
    if (downloadState.registered === true && state.loraChannel === "npu") {
      entry.version.vigenflowManaged = true;
      entry.version.vigenflowMissing = false;
      const option = [...entry.select.options].find((item) => item.value === String(entry.version.id));
      if (option !== undefined) {
        option.textContent = versionLabel(entry.version);
      }
    }
    return;
  }

  if (downloadState?.error) {
    if (managed) {
      entry.button.disabled = true;
      entry.button.textContent = "VigenFlow 已有";
      entry.progress.hidden = true;
      entry.status.textContent = "已在 VigenFlow 清单中";
      return;
    }
    entry.button.disabled = entry.version.downloadable !== true;
    entry.button.textContent = "重试下载";
    entry.progress.hidden = true;
    entry.status.classList.add("error");
    const message = String(downloadState.error);
    entry.status.textContent = message.startsWith("下载失败") ? message : `下载失败：${message}`;
    entry.status.title = message;
    if (!entry.authHinted && /401|登录|Unauthorized|API Key|镜像|直连/i.test(message)) {
      el.loraSiteTokenDetails.open = true;
      entry.authHinted = true;
    }
    return;
  }

  entry.progress.hidden = true;
  if (managed) {
    entry.button.disabled = true;
    entry.button.textContent = "VigenFlow 已有";
    entry.button.title = "该版本已在当前 VigenFlow 模型的清单中；切换到本地通道可以下载副本";
    entry.status.textContent = "已在 VigenFlow 清单中";
    entry.status.title = entry.button.title;
    return;
  }
  const file = entry.file;
  const missingFile = (entry.version.files ?? []).length > 0 && file === null;
  entry.button.disabled = entry.version.downloadable !== true || missingFile;
  if (entry.version.downloadable !== true) {
    entry.button.textContent = "没有 safetensors 文件";
  } else if (missingFile) {
    entry.button.textContent = "没有可下载文件";
  } else {
    entry.button.textContent = isAdmin()
      ? (missing ? "下载并补权重" : "下载到本地")
      : "申请下载";
  }
  if (missing) {
    entry.button.title = isAdmin()
      ? "VigenFlow 清单已有该版本，但条目指向的权重文件缺失；下载后会更新该条目的文件路径"
      : "VigenFlow 清单缺少该权重，提交申请后由管理员下载";
    entry.status.textContent = isAdmin() ? "VigenFlow 缺权重" : "VigenFlow 缺权重，可提交申请";
    entry.status.title = entry.button.title;
    return;
  }
  entry.status.textContent = isAdmin()
    ? formatSizeKB(file?.sizeKB ?? entry.version.sizeKB)
    : "提交后由管理员审核";
}

function populateFiles(entry) {
  const files = entry.version.files ?? [];
  const previous = entry.file?.name ?? "";
  entry.fileSelect.innerHTML = "";
  if (files.length > 1) {
    const managed = state.loraChannel === "npu" && entry.version.vigenflowManaged === true;
    const missing = state.loraChannel === "npu" && entry.version.vigenflowMissing === true;
    for (const file of files) {
      const marks = [file.installed ? "已下载" : "", managed ? "VigenFlow 已有" : missing ? "VigenFlow 缺权重" : ""].filter((mark) => mark !== "");
      const option = create(
        "option",
        "",
        `${file.name}${file.sizeKB === null ? "" : ` · ${formatSizeKB(file.sizeKB)}`}${marks.length === 0 ? "" : ` · ${marks.join(" · ")}`}`,
      );
      option.value = file.name;
      entry.fileSelect.append(option);
    }
    const chosen =
      files.find((file) => file.name === previous) ??
      files.find((file) => file.installed) ??
      files.find((file) => file.primary) ??
      files[0];
    entry.fileSelect.hidden = false;
    entry.fileSelect.value = chosen.name;
    entry.file = chosen;
    return;
  }
  entry.fileSelect.hidden = true;
  entry.file = files[0] ?? null;
}

function applyEntry(entry) {
  const ok = compatible(entry.version);
  entry.compat.hidden = ok;
  entry.compat.title = ok
    ? ""
    : `当前模型使用 ${(currentPreset()?.siteBaseModels ?? []).join(" / ")}，该版本使用 ${entry.version.baseModel}`;
  entry.words.textContent =
    entry.version.trainedWords.length > 0
      ? `触发词 · ${entry.version.trainedWords.join(", ")}`
      : "没有公布触发词";
  entry.words.title = entry.words.textContent;
  const restriction = entry.version.paidAccess === true ? "需付费访问" : "";
  const licenseText = entry.model.licenseText === "" ? "授权信息未提供" : `授权 · ${entry.model.licenseText}`;
  entry.license.textContent = restriction === "" ? licenseText : `${licenseText} · ${restriction}`;
  entry.license.title = entry.license.textContent;
  applyPreview(entry);
  const downloadState = stateFor(entry);
  if (downloadState?.done === true && downloads.has(downloadKey(entry)) === false) {
    entry.notified = true;
  }
  renderDownload(entry, downloadState);
}

function createCard(model) {
  const card = create("article", "site-card");

  const preview = create("div", "site-preview");
  const image = create("img");
  image.loading = "lazy";
  image.decoding = "async";
  image.alt = model.name;
  const placeholder = create("span", "site-preview-empty", "没有预览");
  placeholder.hidden = true;
  const cover = create("div", "site-preview-cover");
  const reveal = create("button", "ghost tiny", "显示 NSFW 预览");
  reveal.type = "button";
  cover.append(reveal);
  cover.hidden = true;
  preview.append(image, placeholder, cover);

  const body = create("div", "site-body");
  const titleRow = create("div", "site-title-row");
  const name = create("h4", "site-name");
  const link = create("a", "", model.name);
  link.href = model.pageUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = [model.licenseText, model.description].filter((value) => typeof value === "string" && value !== "").join("\n\n");
  link.addEventListener("click", (event) => {
    event.preventDefault();
    openSiteDetail(entry);
  });
  name.append(link);
  const compat = create("span", "site-compat", "不兼容当前模型");
  compat.hidden = true;
  titleRow.append(name, compat);

  const baseModels = [...new Set(model.versions.map((version) => version.baseModel).filter((value) => value !== ""))];
  const byline = [
    model.creator,
    baseModels.join(" / "),
    `${formatCount(model.downloads)} 次下载`,
    model.nsfw ? "NSFW" : "",
  ]
    .filter((value) => value !== "")
    .join(" · ");
  const meta = create("p", "site-byline", byline);

  const selectRow = create("div", "site-select-row");
  const versionSelect = create("select", "site-version");
  versionSelect.setAttribute("aria-label", "选择版本");
  for (const version of model.versions) {
    const option = create("option", "", versionLabel(version));
    option.value = String(version.id);
    versionSelect.append(option);
  }
  const preferred = model.versions.find((version) => compatible(version)) ?? model.versions[0];
  versionSelect.value = String(preferred.id);
  versionSelect.disabled = model.versions.length <= 1;
  const fileSelect = create("select", "site-file");
  fileSelect.setAttribute("aria-label", "选择文件");
  fileSelect.hidden = true;
  selectRow.append(versionSelect, fileSelect);

  const words = create("p", "site-words");
  const license = create("p", "site-license", model.licenseText === "" ? "授权信息未提供" : `授权 · ${model.licenseText}`);
  license.title = license.textContent;

  const actions = create("div", "site-actions");
  const button = create("button", "primary small site-download", "下载到本地");
  button.type = "button";
  const viewButton = create("button", "ghost tiny site-view", "在清单中查看");
  viewButton.type = "button";
  viewButton.hidden = true;
  const registerButton = create("button", "ghost tiny site-register", "注册到 VigenFlow");
  registerButton.type = "button";
  registerButton.hidden = true;
  const detailButton = create("button", "ghost tiny site-detail", "详情");
  detailButton.type = "button";
  const status = create("span", "site-download-state");
  const progress = create("div", "site-progress");
  const progressFill = create("span", "site-progress-fill");
  progress.append(progressFill);
  progress.hidden = true;
  actions.append(button, viewButton, registerButton, detailButton, status);

  body.append(titleRow, meta, selectRow, words, license, actions, progress);
  card.append(preview, body);

  const entry = {
    card,
    model,
    link,
    select: versionSelect,
    fileSelect,
    img: image,
    placeholder,
    cover,
    words,
    license,
    compat,
    button,
    viewButton,
    registerButton,
    status,
    progress,
    progressFill,
    version: preferred,
    file: null,
    revealed: model.nsfw !== true,
    imageTicket: 0,
    notified: false,
    errorNotified: false,
    authHinted: false,
    state: null,
  };

  reveal.addEventListener("click", () => {
    entry.revealed = true;
    entry.cover.hidden = true;
    applyPreview(entry);
  });
  versionSelect.addEventListener("change", () => {
    const version = model.versions.find((item) => String(item.id) === versionSelect.value) ?? model.versions[0];
    entry.version = version;
    entry.notified = false;
    entry.errorNotified = false;
    entry.authHinted = false;
    populateFiles(entry);
    applyEntry(entry);
  });
  fileSelect.addEventListener("change", () => {
    entry.file = selectedFile(entry);
    entry.notified = false;
    entry.errorNotified = false;
    entry.authHinted = false;
    applyEntry(entry);
  });
  button.addEventListener("click", () => {
    void download(entry);
  });
  viewButton.addEventListener("click", () => {
    void viewDownload(entry);
  });
  registerButton.addEventListener("click", () => {
    void download(entry);
  });
  detailButton.addEventListener("click", () => {
    openSiteDetail(entry);
  });

  populateFiles(entry);
  applyEntry(entry);
  cards.push(entry);
  return card;
}

function openSiteDetail(entry) {
  const model = entry.model;
  const version = entry.version;
  const baseModels = [...new Set(model.versions.map((item) => item.baseModel).filter((value) => value !== ""))];
  const fileName = entry.file?.name ?? "";
  const previewVisible = model.nsfw !== true || previewMode === "direct" || entry.revealed === true;
  openLoraDetail({
    title: model.name,
    subtitle: [model.creator, model.nsfw ? "NSFW" : "SFW"].filter((value) => value !== "").join(" · "),
    facts: [
      ["当前版本", versionLabel(version)],
      ["基础模型", version.baseModel || baseModels.join(" / ")],
      ["下载量", `${formatCount(model.downloads)} 次`],
      ["授权", model.licenseText === "" ? "未提供" : model.licenseText],
      ["文件", fileName !== "" ? fileName : (version.files ?? []).length === 0 ? "没有可下载文件" : "未选择文件"],
    ],
    triggers: version.trainedWords.join(", "),
    description: model.description,
    link: model.pageUrl,
    source: "Civitai",
    preview: previewVisible ? (model.preview ?? "") : "",
    previewFallback: previewVisible ? (model.previewFallback ?? "") : "",
    previewNote: previewVisible ? "" : (model.preview ? "NSFW 模型，预览在卡片中手动显示" : ""),
  });
}

function scheduleRefresh(entry) {
  const file = entry.state?.file;
  if (!file) {
    return;
  }
  refreshChain = refreshChain
    .then(() => refreshAndVerify(entry, file))
    .catch((error) => setStatus("LoRA 清单刷新失败", error.message));
}

async function refreshAndVerify(entry, file) {
  const attempts = state.loraChannel === "comfyui" ? 4 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const items = await refreshLoras();
    if (items.some((item) => fileKey(item.file) === fileKey(file))) {
      return true;
    }
    if (attempt + 1 < attempts) {
      await delay(650);
    }
  }
  if (state.loraChannel === "comfyui") {
    setStatus("LoRA 已下载", "ComfyUI 清单未刷新，请刷新引擎或重启 ComfyUI");
  } else if (entry.state?.warning) {
    setStatus("LoRA 已下载", entry.state.warning);
  } else if (state.loraChannel === "npu") {
    setStatus("LoRA 已下载", "当前 VigenFlow 清单未包含该文件");
  }
  return false;
}

async function viewDownload(entry) {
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

async function poll() {
  if (!isAdmin()) {
    return;
  }
  if (pollBusy) {
    schedulePoll();
    return;
  }
  pollBusy = true;
  const epoch = stateEpoch;
  try {
    const states = await getJson("/api/loras/site/downloads");
    if (epoch !== stateEpoch) {
      schedulePoll();
      return;
    }
    downloads.clear();
    for (const downloadState of states) {
      downloads.set(String(downloadState.id), downloadState);
    }
    let active = false;
    for (const entry of cards) {
      const key = downloadKey(entry);
      const serverState = downloads.get(key);
      const visibleState = serverState ?? installedState(entry);
      renderDownload(entry, visibleState);
      if (serverState?.running === true) {
        active = true;
      }
      if (serverState?.error && !entry.errorNotified) {
        entry.errorNotified = true;
        const message = `下载失败：${serverState.error}`;
        el.loraSiteStatus.textContent = message;
        if (el.loraSiteOverlay.hidden) {
          setStatus("LoRA 下载失败", serverState.error);
        }
      }
      if (serverState?.done === true && !entry.notified) {
        entry.notified = true;
        el.loraSiteStatus.textContent = `${entry.model.name} 下载完成`;
        if (el.loraSiteOverlay.hidden) {
          setStatus("LoRA 下载完成", serverState.file ?? entry.model.name);
        }
        scheduleRefresh(entry);
      }
    }
    if (active) {
      schedulePoll();
    }
  } catch (error) {
    el.loraSiteStatus.textContent = `读取下载进度失败：${error.message}`;
  } finally {
    pollBusy = false;
  }
}

function schedulePoll() {
  if (pollTimer !== null) {
    return;
  }
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void poll();
  }, 700);
}

function appendEmpty(text) {
  el.loraSiteResults.append(create("p", "site-empty", text));
}

async function download(entry) {
  if (
    entry.version.downloadable !== true ||
    (entry.file === null && (entry.version.files ?? []).length > 0) ||
    (state.loraChannel === "npu" && entry.version.vigenflowManaged === true)
  ) {
    return;
  }
  entry.notified = false;
  entry.errorNotified = false;
  entry.authHinted = false;
  const versionCompatible = compatible(entry.version);
  const npu = state.loraChannel === "npu" && versionCompatible && state.loraModel !== "";
  if (!isAdmin()) {
    entry.button.disabled = true;
    entry.registerButton.disabled = true;
    entry.button.textContent = "正在提交";
    entry.status.classList.remove("error", "done");
    entry.status.textContent = "正在提交下载申请…";
    try {
      await submitDownloadRequest({
        kind: "lora",
        action: "lora-site",
        payload: {
          versionId: Number(entry.version.id),
          fileName: entry.file?.name ?? "",
          allowMirror: false,
          channel: npu ? "npu" : "",
          model: npu ? state.loraModel : "",
        },
      });
      const requested = {
        id: `request:${downloadKey(entry)}`,
        request: true,
        running: false,
        done: false,
        error: null,
        phase: "等待管理员审批",
      };
      downloads.set(downloadKey(entry), requested);
      renderDownload(entry, requested);
      el.loraSiteStatus.textContent = `${entry.model.name} 下载申请已提交`;
    } catch (error) {
      renderDownload(entry, stateFor(entry));
      el.loraSiteStatus.textContent = error.message;
    }
    return;
  }
  saveToken();
  entry.button.disabled = true;
  entry.registerButton.disabled = true;
  entry.button.textContent = "正在开始";
  entry.status.classList.remove("error", "done");
  entry.status.textContent = "正在通知服务端…";
  try {
    const downloadState = await postJson("/api/loras/site/download", {
      versionId: Number(entry.version.id),
      fileName: entry.file?.name ?? "",
      token: el.loraSiteToken.value.trim(),
      allowMirror: el.loraSiteMirror.checked,
      channel: npu ? "npu" : "",
      model: npu ? state.loraModel : "",
    });
    downloads.set(String(downloadState.id), downloadState);
    stateEpoch += 1;
    renderDownload(entry, downloadState);
    el.loraSiteStatus.textContent = `${entry.model.name} 开始下载`;
    schedulePoll();
  } catch (error) {
    renderDownload(entry, { error: error.message, running: false, done: false });
    el.loraSiteStatus.textContent = `下载失败：${error.message}`;
  }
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

async function loadPage(page, reset = false) {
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

function goToPage() {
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

function scheduleSearch() {
  if (el.loraSiteOverlay.hidden) {
    return;
  }
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchTimer = null;
    void loadPage(1, true);
  }, 250);
}

function searchNow() {
  clearTimeout(searchTimer);
  searchTimer = null;
  void loadPage(1, true);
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
  clearTimeout(searchTimer);
  searchTimer = null;
  searchAbort?.abort();
  el.loraSiteOverlay.hidden = true;
  el.loraSiteOpen.focus();
  void poll();
}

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
  el.loraSitePreview.addEventListener("change", savePreviewMode);
  el.loraSitePrev.addEventListener("click", () => {
    clearTimeout(searchTimer);
    searchTimer = null;
    void loadPage(currentPage - 1);
  });
  el.loraSiteNext.addEventListener("click", () => {
    clearTimeout(searchTimer);
    searchTimer = null;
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