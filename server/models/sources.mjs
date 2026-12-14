// iGPU Draw 的已知模型来源。
//
// 条目来自工作台基础模型与 TheNoise 官方配方；其他模型可以从 ModelScope
// 或 Hugging Face 仓库按仓库名与文件路径安装。已知来源可以优先复用其他
// 模型根目录或本地缓存。目标路径始终相对于所选模型根目录。

import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { KNOWN_SOURCES } from "./known-sources.mjs";
import { thenoiseSources } from "./presets/thenoise.mjs";
import { expandHome } from "../core/platform.mjs";

export const MODEL_SOURCES = [...thenoiseSources(), ...KNOWN_SOURCES];

export function sourceById(id) {
  return MODEL_SOURCES.find((source) => source.id === id) ?? null;
}

export function sourceForPath(relative) {
  return MODEL_SOURCES.find((source) => source.path === relative) ?? null;
}

function encodePath(value) {
  return value.split("/").map((part) => encodeURIComponent(part)).join("/");
}

// 仓库文件地址：ModelScope 与 Hugging Face 使用各自的下载接口。
function repositoryUrl(provider, repo, revision, file) {
  const cleanRepo = String(repo ?? "").trim().replace(/^\/+|\/+$/g, "");
  const cleanFile = String(file ?? "").trim().replace(/^\/+/, "");
  const cleanRevision = String(revision ?? "").trim() || (provider === "modelscope" ? "master" : "main");
  if (cleanRepo === "" || cleanFile === "") {
    throw new Error("仓库名称与文件路径不能为空");
  }
  if (provider === "modelscope") {
    return `https://modelscope.cn/api/v1/models/${encodePath(cleanRepo)}/repo?Revision=${encodeURIComponent(
      cleanRevision,
    )}&FilePath=${encodeURIComponent(cleanFile)}`;
  }
  if (provider === "huggingface") {
    const endpoint = (process.env.HF_ENDPOINT ?? "https://huggingface.co").replace(/\/+$/, "");
    return `${endpoint}/${encodePath(cleanRepo)}/resolve/${encodeURIComponent(cleanRevision)}/${encodePath(cleanFile)}`;
  }
  throw new Error("未知的模型仓库来源");
}

export function sourceUrl(source) {
  const provider = source.provider === "huggingface" ? "huggingface" : "modelscope";
  const revision = source.revision ?? (provider === "huggingface" ? "main" : "master");
  return repositoryUrl(provider, source.repo, revision, source.file);
}

export function huggingFaceEndpoints() {
  const configured = String(process.env.HF_ENDPOINT ?? "").trim().replace(/\/+$/, "");
  const mirror = String(process.env.HF_MIRROR ?? "https://hf-mirror.com").trim().replace(/\/+$/, "");
  return [...new Set([configured, mirror, "https://huggingface.co"].filter((value) => value !== ""))];
}

// 同一仓库文件的候选地址：先使用配置的端点和镜像，最后回落到官方地址。
export function repositoryUrls(provider, repo, revision, file) {
  if (provider !== "huggingface") {
    return [repositoryUrl(provider, repo, revision, file)];
  }
  const cleanRevision = String(revision ?? "").trim() || "main";
  return huggingFaceEndpoints().map((endpoint) => {
    const cleanRepo = String(repo ?? "").trim().replace(/^\/+|\/+$/g, "");
    const cleanFile = String(file ?? "").trim().replace(/^\/+/, "");
    if (cleanRepo === "" || cleanFile === "") {
      throw new Error("仓库名称与文件路径不能为空");
    }
    return `${endpoint}/${encodePath(cleanRepo)}/resolve/${encodeURIComponent(cleanRevision)}/${encodePath(cleanFile)}`;
  });
}

export function sourceUrls(source) {
  const provider = source.provider === "huggingface" ? "huggingface" : "modelscope";
  const revision = source.revision ?? (provider === "huggingface" ? "main" : "master");
  return repositoryUrls(provider, source.repo, revision, source.file);
}

function configuredCacheRoot(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") {
    return null;
  }
  return path.resolve(expandHome(text));
}

function cacheRoots() {
  const roots = [
    configuredCacheRoot(process.env.MODEL_CACHE),
    configuredCacheRoot(process.env.HF_HUB_CACHE),
    path.join(os.homedir(), ".cache", "huggingface", "hub"),
    path.join(os.homedir(), ".cache", "modelscope", "hub"),
    path.join(os.homedir(), ".cache", "modelscope"),
  ];
  return [...new Set(roots.filter((root) => typeof root === "string" && root !== ""))];
}

function snapshotFile(directory, source) {
  const snapshots = path.join(directory, "snapshots");
  if (!existsSync(snapshots)) {
    return null;
  }
  let entries;
  try {
    entries = readdirSync(snapshots, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const file = path.join(snapshots, entry.name, source.file);
    if (!existsSync(file)) {
      continue;
    }
    try {
      if (statSync(file).size !== source.bytes) {
        continue;
      }
    } catch {
      continue;
    }
    return file;
  }
  return null;
}

// 查找已经存在的缓存文件；优先使用与来源仓库匹配的快照目录。
export function findCachedSource(source) {
  const repos = [
    `modelscope--models--${source.repo.replace("/", "--")}`,
    `models--${source.repo.replace("/", "--")}`,
  ];
  for (const root of cacheRoots()) {
    for (const repo of repos) {
      const found = snapshotFile(path.join(root, repo), source);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}