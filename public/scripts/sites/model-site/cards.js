// 模型站点卡片：版本/文件选择、预览、下载状态渲染与卡片构建。
import { el } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { create } from "../../core/ui.js";
import { MODEL_CATEGORIES } from "../../models/shared.js";
import { formatCount, formatSizeKB } from "../common.js";
import { openModelDetail } from "./detail.js";
import { attachDownload, download } from "./polling.js";
import { previewMode, roots } from "./state.js";

export function selectedVersion(entry) {

  return entry.model.versions[entry.versionIndex] ?? entry.model.versions[0];
}

export function selectedFile(entry) {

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

export function setStatusText(text) {

  el.modelSiteStatus.textContent = text;
}
export function showPreview(entry) {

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

export function renderDownload(entry) {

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

export function buildCard(model) {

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
