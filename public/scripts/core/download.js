// 浏览器文件下载：统一使用同源附件接口，兼容微信内置浏览器的下载限制。
//
// 普通浏览器通过 download 属性与 Content-Disposition 下载；移动端微信无法执行
// 图片和文件下载，由调用方打开保存指引浮层。

export function isWeChatBrowser() {
  const userAgent = typeof navigator === "object" ? navigator.userAgent : "";
  return /MicroMessenger/i.test(userAgent) || /wxwork/i.test(userAgent);
}

export function isMobileWeChat() {
  if (!isWeChatBrowser()) {
    return false;
  }
  const userAgent = typeof navigator === "object" ? navigator.userAgent : "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

export function downloadUrl(url) {
  const target = new URL(url, window.location.href);
  if (target.origin === window.location.origin) {
    target.searchParams.set("download", "1");
  }
  return target.href;
}

export function triggerFileDownload(url, fileName) {
  const href = downloadUrl(url);
  if (isWeChatBrowser()) {
    window.location.href = href;
    return;
  }
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
}
