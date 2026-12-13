// OpenVINO 官方模型安装：从 Hugging Face 下载已经转换好的 IR 目录。
//
// 整个目录作为一个下载任务进入统一下载管理器。任务先写入隐藏的临时目录，
// 下载完成后验证 model_index.json 或 IR XML，再原子重命名到模型根目录。

import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { downloadFromMirrors, enqueue } from "../downloads/index.mjs";
import { isOpenvinoModelDirectory, openvinoModelRoot } from "./openvino/paths.mjs";
import { invalidateOpenvinoCache } from "./presets/openvino.mjs";
import { openvinoCatalogModel } from "./presets/openvino-catalog.mjs";
import { huggingFaceEndpoints, repositoryUrls } from "./sources.mjs";
import { enqueueOpenvinoConversion } from "./openvino-convert.mjs";

const FETCH_TIMEOUT_MS = 30000;

function fetchSignal(signal) {
  return signal === undefined
    ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
    : AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]);
}

async function modelFiles(repo, signal) {
  let lastError = null;
  for (const endpoint of huggingFaceEndpoints()) {
    try {
      const response = await fetch(`${endpoint}/api/models/${repo}/tree/main?recursive=true`, {
        headers: { "user-agent": "iGPU Draw" },
        signal: fetchSignal(signal),
      });
      if (!response.ok) {
        lastError = new Error(`读取 Hugging Face 模型清单失败：HTTP ${response.status}`);
        continue;
      }
      const entries = await response.json();
      if (!Array.isArray(entries)) {
        lastError = new Error("Hugging Face 返回的模型清单格式不正确");
        continue;
      }
      return entries
        .filter((entry) => entry.type === "file" && typeof entry.path === "string")
        .map((entry) => ({
          path: entry.path,
          bytes: Math.max(0, Number(entry.size) || 0),
        }));
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("无法读取 Hugging Face 模型清单");
}

function safeSegments(relative) {
  return relative.split("/").filter((segment) => segment !== "");
}

function fileContext(ctx, completed, total, relative) {
  return {
    signal: ctx.signal,
    store: {},
    get cancelled() {
      return ctx.cancelled;
    },
    get paused() {
      return ctx.paused;
    },
    report(update) {
      if (typeof update.received === "number") {
        ctx.report({
          phase: "下载模型",
          received: completed + update.received,
          total,
          detail: relative,
        });
        return;
      }
      if (typeof update.phase === "string") {
        ctx.report({ phase: update.phase, detail: relative });
      }
    },
    setCleanup(cleanup) {
      ctx.setCleanup(cleanup);
    },
  };
}

async function runInstall(ctx, model) {
  const root = openvinoModelRoot();
  await mkdir(root, { recursive: true });
  const target = path.join(root, model.directory);
  if (isOpenvinoModelDirectory(target)) {
    throw new Error(`OpenVINO 模型已安装：${model.directory}`);
  }
  const partial = path.join(root, `.${model.directory}.partial`);
  await mkdir(partial, { recursive: true });

  ctx.report({ phase: "读取模型清单", detail: model.repo });
  const files = await modelFiles(model.repo, ctx.signal);
  if (files.length === 0) {
    throw new Error("Hugging Face 模型没有文件");
  }
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  ctx.report({ phase: "下载模型", received: 0, total });

  let completed = 0;
  for (const file of files) {
    if (ctx.cancelled) {
      throw new Error("模型下载已取消");
    }
    const segments = safeSegments(file.path);
    if (segments.length === 0 || segments.some((segment) => segment === "..")) {
      throw new Error(`模型文件路径不合法：${file.path}`);
    }
    const destination = path.join(partial, ...segments);
    const result = await downloadFromMirrors(fileContext(ctx, completed, total, file.path), {
      urls: repositoryUrls("huggingface", model.repo, "main", file.path),
      target: destination,
      expectedBytes: file.bytes,
      allowResume: true,
      reuseExisting: true,
      rejectText: true,
    });
    completed += result.bytes;
    ctx.report({ phase: "下载模型", received: completed, total, detail: file.path });
  }

  if (!isOpenvinoModelDirectory(partial)) {
    throw new Error("下载内容不是有效的 OpenVINO IR 模型目录");
  }
  await rm(target, { recursive: true, force: true });
  await rename(partial, target);
  invalidateOpenvinoCache();
  ctx.report({ phase: "完成", received: total, total });
  return { root: "openvino", path: model.directory, bytes: total };
}

export function installOpenvinoModel(id) {
  const model = openvinoCatalogModel(typeof id === "string" ? id : "");
  if (model === null) {
    throw new Error("未知的 OpenVINO 模型");
  }
  if (model.mode === "convert") {
    return enqueueOpenvinoConversion({
      repo: model.repo,
      directory: model.directory,
      weightFormat: model.weightFormat ?? "int8",
      task: model.task ?? "stable-diffusion",
      label: `${model.family} ${model.precision}`,
    });
  }
  const target = path.join(openvinoModelRoot(), model.directory);
  if (isOpenvinoModelDirectory(target)) {
    throw new Error(`OpenVINO 模型已安装：${model.directory}`);
  }
  return enqueue({
    kind: "model",
    subject: `openvino:${model.id}`,
    label: `OpenVINO · ${model.family} ${model.precision}`,
    source: `https://huggingface.co/${model.repo}`,
    target,
    total: model.bytes,
    phase: "排队中",
    replaceFinishedSubject: true,
    pausable: true,
    cancellable: true,
    retryable: true,
    meta: { openvinoId: model.id, directory: model.directory },
    runner: (ctx) => runInstall(ctx, model),
  });
}

export async function deleteOpenvinoModel(id) {
  const model = openvinoCatalogModel(typeof id === "string" ? id : "");
  if (model === null) {
    throw new Error("未知的 OpenVINO 模型");
  }
  const target = path.join(openvinoModelRoot(), model.directory);
  if (!isOpenvinoModelDirectory(target)) {
    throw new Error(`OpenVINO 模型未安装：${model.directory}`);
  }
  await rm(target, { recursive: true, force: true });
  await rm(path.join(openvinoModelRoot(), `.${model.directory}.partial`), { recursive: true, force: true });
  invalidateOpenvinoCache();
  return { root: "openvino", path: model.directory };
}
