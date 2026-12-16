// GitHub 公开下载地址的候选列表：直接地址与配置镜像前缀，下载流程负责测速与回退。

import { runtimeSettings } from "./runtime-settings.mjs";
import { githubMirrorPrefixes } from "./github-mirrors.mjs";

const DOWNLOAD_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "raw.githubusercontent.com",
  "codeload.github.com",
]);

export function isGithubDownloadUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function expandGithubUrls(urls) {
  const result = [];
  const seen = new Set();
  const add = (value) => {
    if (typeof value === "string" && value !== "" && !seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  };
  for (const raw of urls) {
    if (typeof raw !== "string" || raw === "") {
      continue;
    }
    let canonical = raw;
    try {
      canonical = new URL(raw).toString();
    } catch {
      add(raw);
      continue;
    }
    add(canonical);
    if (!isGithubDownloadUrl(canonical)) {
      continue;
    }
    for (const prefix of githubMirrorPrefixes(runtimeSettings().network)) {
      add(`${prefix}${canonical}`);
    }
  }
  return result;
}

export function githubMirrorUrls(url) {
  return expandGithubUrls([url]);
}
