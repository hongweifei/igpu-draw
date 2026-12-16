// LoRA 站点卡片与详情弹窗。
import { formatCount } from "../../core/format.js";
import { create } from "../../core/ui.js";
import { openLoraDetail } from "../lora-detail.js";
import { download } from "./downloads.js";
import {
  applyEntry,
  applyPreview,
  populateFiles,
  selectedFile,
  versionLabel,
} from "./render.js";
import { cards, previewMode } from "./state.js";

export function createCard(model) {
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
    document.dispatchEvent(new CustomEvent("lora-site-view-download", { detail: entry }));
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
