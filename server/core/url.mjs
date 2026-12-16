// URL 公共读取：主机名与来源在下载镜像、助手与 Hugging Face 令牌判断中共用。

export function urlHostname(value) {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function urlOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return String(value ?? "");
  }
}
