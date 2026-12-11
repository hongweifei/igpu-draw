// iGPU Draw 基础模型的已知来源。
//
// 条目覆盖当前预设真正使用的核心权重；其他模型可以从 ModelScope 或
// Hugging Face 仓库按仓库名与文件路径安装。已知来源可以优先复用其他模型
// 根目录或本地缓存。目标路径始终相对于所选模型根目录。

import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const MODEL_SOURCES = [
  {
    id: "anima-diffusion",
    label: "Anima Turbo 1.2b",
    path: "diffusion_models/anima-turbo-v1.2b.safetensors",
    repo: "circlestone-labs/Anima",
    revision: "master",
    file: "split_files/diffusion_models/anima-turbo-v1.2b.safetensors",
    bytes: 4182230656,
    sha256: "15e47432107d9786008f9f0e0825b84db65f5b1a83f9cb6bdae08bd612abc25e",
  },
  {
    id: "anima-text-encoder",
    label: "Anima 文本编码器",
    path: "text_encoders/qwen_3_06b_base.safetensors",
    repo: "circlestone-labs/Anima",
    revision: "master",
    file: "split_files/text_encoders/qwen_3_06b_base.safetensors",
    bytes: 1192135096,
    sha256: "cd2a512003e2f9f3cd3c32a9c3573f820bb28c940f73c57b1ddaa983d9223eba",
  },
  {
    id: "anima-vae",
    label: "Anima VAE",
    path: "vae/qwen_image_vae.safetensors",
    repo: "circlestone-labs/Anima",
    revision: "master",
    file: "split_files/vae/qwen_image_vae.safetensors",
    bytes: 253806246,
    sha256: "a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f",
  },
  {
    id: "flux2-diffusion",
    label: "FLUX.2 Klein 4B 扩散模型",
    path: "diffusion_models/flux-2-klein-4b.safetensors",
    repo: "Comfy-Org/vae-text-encorder-for-flux-klein-4b",
    revision: "master",
    file: "split_files/diffusion_models/flux-2-klein-4b.safetensors",
    bytes: 7751105712,
    sha256: "ec3d4e733a771f61c052fb4856c48b336c55eaf2c65487c2a1faeb9bbda7a343",
  },
  {
    id: "flux2-text-encoder",
    label: "FLUX.2 文本编码器",
    path: "text_encoders/qwen_3_4b.safetensors",
    repo: "Comfy-Org/vae-text-encorder-for-flux-klein-4b",
    revision: "master",
    file: "split_files/text_encoders/qwen_3_4b.safetensors",
    bytes: 8044982048,
    sha256: "6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a",
  },
  {
    id: "flux2-vae",
    label: "FLUX.2 VAE",
    path: "vae/flux2-vae.safetensors",
    repo: "Comfy-Org/vae-text-encorder-for-flux-klein-4b",
    revision: "master",
    file: "split_files/vae/flux2-vae.safetensors",
    bytes: 336211292,
    sha256: "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3",
  },
];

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
export function repositoryUrl(provider, repo, revision, file) {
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
  return repositoryUrl("modelscope", source.repo, source.revision ?? "master", source.file);
}

function cacheRoots() {
  const roots = [
    process.env.MODEL_CACHE,
    process.env.HF_HUB_CACHE,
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