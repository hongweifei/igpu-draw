// LoRA 站点条目的兼容性、预览、文件选择、下载状态渲染与卡片。
import { el } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { currentPreset, state } from "../../core/store.js";
import { create } from "../../core/ui.js";
import { formatCount, formatSizeKB } from "../common.js";
import { openLoraDetail } from "../lora-detail.js";
import { download, viewDownload } from "./actions.js";
import { cards, downloads, previewMode } from "./state.js";

export function compatible(version) {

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
function selectedFile(entry) {
  const files = entry.version.files ?? [];
  return files.find((file) => file.name === entry.fileSelect.value) ?? files.find((file) => file.primary) ?? files[0] ?? null;
}

export function downloadKey(entry) {
  return entry.file === null ? String(entry.version.id) : `${entry.version.id}:${entry.file.name}`;
}

export function installedState(entry) {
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

export function stateFor(entry) {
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

export function applyPreview(entry) {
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

export function renderDownload(entry, downloadState) {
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
