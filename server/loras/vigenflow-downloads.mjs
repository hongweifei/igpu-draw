// VigenFlow 清单中缺失 LoRA 的下载任务。
//
// 这些文件属于模型自己的权重目录，不属于工作台统一的 LoRA 目录；
// 下载仍然经过统一下载管理器，从而共享队列、进度、暂停与解压后的状态。

import path from "node:path";
import { missingLoras } from "../backends/vigenflow-loras.mjs";
import { normalizeFsText } from "../core/platform.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";
import { enqueue, resumeTask, taskBySubject } from "../downloads/manager.mjs";
import { downloadFile } from "../downloads/transfer.mjs";

const ACTIVE = new Set(["queued", "running"]);

// 清单里的 source 可能是模型页面而不是文件地址。Hugging Face 与 Civitai
// 都有稳定的文件入口，下载任务统一先把页面地址解析成文件地址。
function resolveSource(source, file) {
  let url;
  try {
    url = new URL(source);
  } catch {
    return source;
  }
  if (url.pathname.toLowerCase().endsWith(".safetensors")) {
    return source;
  }
  if (url.hostname === "huggingface.co") {
    const segments = url.pathname.split("/").filter((item) => item !== "");
    if (segments.length >= 2) {
      return `https://huggingface.co/${segments[0]}/${segments[1]}/resolve/main/${path.basename(file)}`;
    }
  }
  if (url.hostname.endsWith("civitai.com")) {
    const version = url.searchParams.get("modelVersionId");
    if (version !== null && /^\d+$/.test(version)) {
      return `https://civitai.com/api/download/models/${version}`;
    }
  }
  return source;
}

function matching(entries, file) {
  if (typeof file !== "string" || file === "") {
    return entries;
  }
  const wanted = normalizeFsText(path.basename(file));
  const exact = normalizeFsText(file);
  return entries.filter(
    (entry) => typeof entry.file === "string"
      && (normalizeFsText(entry.file) === exact || normalizeFsText(path.basename(entry.file)) === wanted),
  );
}

export async function downloadLoras(model, file = "") {
  if (typeof model !== "string" || model === "") {
    throw new Error("缺少 VigenFlow 模型标识");
  }
  const missing = matching(await missingLoras(model), file);
  if (missing.length === 0) {
    throw new Error("该模型没有缺失的 LoRA");
  }
  const tasks = [];
  for (const entry of missing) {
    const source = resolveSource(entry.source, entry.file);
    const subject = `vigenflow-lora:${model}:${entry.file}`;
    const existing = taskBySubject(subject);
    if (existing !== null) {
      if (existing.status === "paused") {
        tasks.push(resumeTask(existing.id));
        continue;
      }
      if (ACTIVE.has(existing.status)) {
        tasks.push(existing);
        continue;
      }
    }
    tasks.push(enqueue({
      kind: "lora",
      subject,
      label: `VigenFlow LoRA · ${path.basename(entry.file, ".safetensors")}`,
      source,
      target: entry.target,
      detail: path.basename(entry.file),
      meta: { model, file: path.basename(entry.file) },
      retry: {
        kind: "download",
        url: source,
        result: { model, file: path.basename(entry.file) },
      },
      replaceFinishedSubject: true,
      network: true,
      runner: async (ctx) => {
        ctx.report({ phase: "下载 LoRA", detail: path.basename(entry.file) });
        await downloadFile(ctx, {
          url: source,
          target: entry.target,
          validate: validateSafetensors,
          reuseExisting: true,
        });
        return { model, file: entry.file };
      },
    }));
  }
  return tasks;
}
