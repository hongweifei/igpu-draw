// 微信内置浏览器的保存指引：图片支持长按保存，其他文件引导在浏览器打开或复制下载链接。

import { copyText } from "../core/clipboard.js";
import { downloadUrl } from "../core/download.js";
import { showToast } from "../core/toast.js";

const overlay = document.getElementById("wechatDownloadOverlay");
const title = document.getElementById("wechatDownloadTitle");
const hint = document.getElementById("wechatDownloadHint");
const body = document.getElementById("wechatDownloadBody");
const footHint = document.getElementById("wechatDownloadFootHint");
const closeButton = document.getElementById("wechatDownloadClose");
const copyButton = document.getElementById("wechatDownloadCopy");
let currentDownloadUrl = "";
let initialized = false;

function close() {
  if (overlay === null) {
    return;
  }
  overlay.hidden = true;
  body.innerHTML = "";
  currentDownloadUrl = "";
}

function initialize() {
  if (initialized || overlay === null) {
    return;
  }
  initialized = true;
  closeButton.addEventListener("click", close);
  copyButton.addEventListener("click", async () => {
    if (currentDownloadUrl === "") {
      return;
    }
    try {
      await copyText(currentDownloadUrl);
      showToast("下载链接已复制", { detail: "可在手机浏览器中粘贴下载" });
    } catch (error) {
      showToast("复制失败", { detail: error.message, kind: "error" });
    }
  });
}

function fileCard(fileName, label) {
  const card = document.createElement("div");
  card.className = "wechat-download-file";
  const icon = document.createElement("span");
  icon.className = "wechat-download-file-icon";
  icon.textContent = label;
  const name = document.createElement("strong");
  name.textContent = fileName;
  card.append(icon, name);
  return card;
}

export function openWeChatDownload({ kind = "file", url, fileName, title: customTitle = "" }) {
  initialize();
  if (overlay === null) {
    return;
  }
  currentDownloadUrl = downloadUrl(url);
  body.innerHTML = "";
  if (kind === "image") {
    title.textContent = customTitle || "保存图片";
    hint.textContent = "长按下方图片，选择「保存图片」即可保存到手机相册。";
    footHint.textContent = "也可以点击右上角，在浏览器中打开后下载。";
    const image = document.createElement("img");
    image.className = "wechat-download-image";
    image.src = url;
    image.alt = fileName;
    image.decoding = "async";
    body.append(image);
  } else if (kind === "video") {
    title.textContent = customTitle || "保存视频";
    hint.textContent = "微信内无法直接下载视频，请点击右上角选择「在浏览器打开」后下载。";
    footHint.textContent = "也可以复制下载链接，在手机浏览器中打开。";
    body.append(fileCard(fileName, "视频"));
  } else {
    title.textContent = customTitle || "下载文件";
    hint.textContent = "微信内无法直接下载文件，请点击右上角选择「在浏览器打开」后下载。";
    footHint.textContent = "也可以复制下载链接，在手机浏览器中打开。";
    body.append(fileCard(fileName, "文件"));
  }
  overlay.hidden = false;
}
