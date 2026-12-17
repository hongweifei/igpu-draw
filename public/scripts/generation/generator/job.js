// 作业进度界面与轮询收尾。
import { getJson, postJson } from "../../core/api.js";
import { delay } from "../../core/async.js";
import { el, setStatus } from "../../core/dom.js";
import { formatBytes } from "../../core/format.js";
import { showToast } from "../../core/toast.js";
import { state } from "../../core/store.js";
import { addSavedResult } from "../../results/gallery.js";
import { syncControls } from "../catalog/controls.js";
import { beginPreview, hidePreview, showPreview } from "../preview.js";
import { refreshStatus } from "../status.js";
import { setActiveJobId } from "./state.js";

const GENERATE_POLL_MS = 700;

const LOAD_POLL_MS = 400;

const STAGE_LABELS = {
  queued: "排队中",
  loading: "装载模型",
  downloading: "下载模型",
  ready: "准备就绪",
  preparing: "准备采样",
  prompting: "生成提示词",
  conditioning: "提示词编码",
  sampling: "采样中",
  generating: "生成中",
  postprocessing: "后处理",
  upscaling: "放大",
  cutting: "分段",
  encoding: "编码",
  decoding: "图像解码",
  saving: "写入结果",
  completed: "已完成",
};
async function awaitJob(jobId, intervalMs, onUpdate = null, sincePreview = null) {

  let previewVersion = sincePreview;
  while (true) {
    await delay(intervalMs);
    const query = previewVersion === null ? "" : `?preview=${encodeURIComponent(previewVersion)}`;
    const job = await getJson(`/api/job/${jobId}${query}`);
    if (typeof job.previewVersion === "number") {
      previewVersion = job.previewVersion;
    }
    if (onUpdate !== null) {
      onUpdate(job);
    }
    if (job.status !== "running") {
      return job;
    }
  }
}

function timingText(timings) {
  if (timings === null || typeof timings !== "object") {
    return "";
  }
  const parts = [];
  const add = (label, value) => {
    const number = Number(value);
    if (Number.isFinite(number) && number >= 50) {
      parts.push(`${label} ${(number / 1000).toFixed(1)} 秒`);
    }
  };
  add("下载", timings.downloading);
  add("加载", timings.loading);
  add("生成", timings.generating);
  add("保存", timings.saving);
  return parts.join(" · ");
}

function renderProgress(job) {
  const stage = STAGE_LABELS[job.progress.stage] ?? job.progress.stage ?? "处理中";
  const seconds = (job.progress.elapsedMs / 1000).toFixed(1);
  el.jobTitle.textContent = `${stage} · ${seconds} 秒`;
  const detail = job.progress.detail ?? "";
  const total = Number(job.progress.total) || 0;
  const completed = Number(job.progress.completed) || 0;
  const progressText = total > 0
    ? (job.progress.unit === "bytes"
      ? `${formatBytes(completed)} / ${formatBytes(total)}`
      : `第 ${completed} / ${total} 步`)
    : "";
  el.jobDetail.textContent = [detail, progressText, timingText(job.timings)].filter((item) => item !== "").join(" · ");

  const ratio = total > 0 ? completed / total : 0;
  if (ratio > 0) {
    el.jobFill.classList.remove("indeterminate");
    el.jobFill.style.width = `${Math.min(100, ratio * 100).toFixed(1)}%`;
  } else {
    el.jobFill.classList.add("indeterminate");
  }
}

export function beginJobUi({ kind, title, detail, previewChannel = null }) {
  state.busy = true;
  state.jobKind = kind;
  el.jobBanner.hidden = false;
  el.jobTitle.textContent = title;
  el.jobDetail.textContent = detail;
  el.cancelJob.hidden = kind !== "generate" && kind !== "load";
  el.cancelJob.disabled = false;
  el.cancelJob.textContent = "停止";
  if (kind === "generate") {
    beginPreview(previewChannel);
  } else {
    hidePreview();
  }
  syncControls();
  document.dispatchEvent(new CustomEvent("job-state-change"));
}

export function endJobUi() {
  el.jobBanner.hidden = true;
  hidePreview();
  el.jobFill.classList.remove("indeterminate");
  el.jobFill.style.width = "0%";
  el.cancelJob.hidden = true;
  el.cancelJob.disabled = false;
  el.cancelJob.textContent = "停止";
  setActiveJobId(null);
  state.busy = false;
  state.jobKind = null;
  syncControls();
  document.dispatchEvent(new CustomEvent("job-state-change"));
}

export async function finishGeneration(jobId) {
  const job = await awaitJob(jobId, GENERATE_POLL_MS, (update) => {
    renderProgress(update);
    showPreview(update);
  }, -1);
  if (job.status === "completed") {
    if (job.result === null || job.result === undefined) {
      throw new Error("生成结果没有写入存储");
    }
    addSavedResult(job.result);
    document.dispatchEvent(new CustomEvent("result-saved", { detail: job.result }));
    const breakdown = timingText(job.result.timings);
    setStatus(
      "生成完成",
      `${job.result.imageCount} 个结果，总用时 ${(job.result.durationMs / 1000).toFixed(1)} 秒${breakdown === "" ? "" : ` · ${breakdown}`}`,
    );
    return job;
  }
  if (job.status === "cancelled") {
    setStatus("已停止生成", "本次结果未保存");
    return job;
  }
  throw new Error(job.error ?? "后端生成失败");
}

export async function finishLoad(jobId, label = "") {
  const job = await awaitJob(jobId, LOAD_POLL_MS, (update) => {
    renderProgress(update);
    const seconds = (update.progress.elapsedMs / 1000).toFixed(1);
    const name = label === "" ? "" : ` ${label}`;
    el.jobTitle.textContent = `正在装载${name} · ${seconds} 秒`;
  });
  if (job.status === "failed") {
    throw new Error(job.error ?? "装载失败");
  }
  if (job.status === "cancelled") {
    setStatus("已停止装载", "");
    return job;
  }
  const seconds = (job.progress.elapsedMs / 1000).toFixed(1);
  setStatus("模型已装载", `${label === "" ? "当前模型" : label} · 用时 ${seconds} 秒`);
  await refreshStatus();
  return job;
}

export function handleGenerationError(error, jobId) {
  const timeout = error.name === "AbortError" || error.name === "TimeoutError";
  const detail = timeout ? "请求超过十五分钟，已终止" : String(error.message || "后端生成失败");
  setStatus("生成失败", detail);
  showToast("生成失败", { detail, kind: "error", timeout: 12000 });
  if (jobId !== null) {
    void postJson(`/api/cancel/${jobId}`, {}).catch(() => {});
  }
}
