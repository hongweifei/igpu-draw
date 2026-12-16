// GitHub 下载镜像配置：内置公共前缀与运行设置解析。

export const DEFAULT_GITHUB_MIRRORS = [
  "https://ghfast.top/",
  "https://gh-proxy.com/",
  "https://ghproxy.link/",
  "https://mirror.ghproxy.com/",
];

export function normalizeGithubMirror(value) {
  const text = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
  if (text === "") {
    return "";
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "";
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}/`;
}

export function githubMirrorPrefixes(network) {
  const raw = typeof network?.githubMirrors === "string" ? network.githubMirrors : "";
  const configured = raw
    .split(/[\s,]+/)
    .map((part) => normalizeGithubMirror(part))
    .filter((part) => part !== "");
  if (configured.length > 0) {
    return [...new Set(configured)];
  }
  return [...DEFAULT_GITHUB_MIRRORS];
}
