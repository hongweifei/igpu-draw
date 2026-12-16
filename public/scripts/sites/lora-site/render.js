// LoRA 站点条目状态渲染：兼容性、预览、下载状态与文件选择。
import { el } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { currentPreset, state } from "../../core/store.js";
import { formatSizeKB } from "../../core/format.js";
import { create } from "../../core/ui.js";
import { downloads, previewMode } from "./state.js";

export function compatible(version) {

  const bases = currentPreset()?.siteBaseModels ?? [];
  return bases.length === 0 || bases.includes(version.baseModel);
}

export function versionLabel(version) {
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
export function selectedFile(entry) {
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

export function populateFiles(entry) {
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

export function applyEntry(entry) {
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
