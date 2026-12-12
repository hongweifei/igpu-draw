// VigenFlow 默认 LoRA 的下载任务。
//
// 这些文件属于模型自己的权重目录，不属于工作台统一的 LoRA 目录；
// 下载仍然经过统一下载管理器，从而共享队列、进度、暂停与解压后的状态。

import path from "node:path";
import { missingDefaultLoras } from "../backends/vigenflow-loras.mjs";
import { validateSafetensors } from "../core/safetensors.mjs";
import { enqueue, taskBySubject } from "../downloads/index.mjs";
import { downloadFile } from "../downloads/transfer.mjs";

const ACTIVE = new Set(["queued", "running", "paused"]);

function matching(entries, file) {
  if (typeof file !== "string" || file === "") {
    return entries;
  }
  const wanted = path.basename(file);
  return entries.filter(
    (entry) => entry.file === file || path.basename(entry.file) === wanted,
  );
}

export async function downloadDefaultLoras(model, file = "") {
  if (typeof model !== "string" || model === "") {
    throw new Error("缺少 VigenFlow 模型标识");
  }
  const missing = matching(await missingDefaultLoras(model), file);
  if (missing.length === 0) {
    throw new Error("该模型没有缺失的默认 LoRA");
  }
  const tasks = [];
  for (const entry of missing) {
    const subject = `vigenflow-lora:${model}:${entry.file}`;
    const existing = taskBySubject(subject);
    if (existing !== null && ACTIVE.has(existing.status)) {
      tasks.push(existing);
      continue;
    }
    tasks.push(enqueue({
      kind: "lora",
      subject,
      label: `VigenFlow LoRA · ${path.basename(entry.file, ".safetensors")}`,
      source: entry.source,
      target: entry.target,
      detail: path.basename(entry.file),
      meta: { model, file: path.basename(entry.file) },
      replaceFinishedSubject: true,
      network: true,
      runner: async (ctx) => {
        ctx.report({ phase: "下载 LoRA", detail: path.basename(entry.file) });
        await downloadFile(ctx, {
          url: entry.source,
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
