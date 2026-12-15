// 作业的提交、轮询与刷新恢复。

import { getJson, postJson } from "../core/api.js";
import { delay } from "../core/async.js";
import { formatBytes } from "../core/format.js";
import { syncControls } from "./catalog.js";
import { el, setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { addSavedResult } from "../results/gallery.js";
import { buildRequest } from "./params.js";
import { MODES, currentPreset, state } from "../core/store.js";
import { beginPreview, hidePreview, showPreview } from "./preview.js";
import { refreshStatus } from "./status.js";

const GENERATE_POLL_MS = 700;
const LOAD_POLL_MS = 400;

const STAGE_LABELS = {
  queued: "排队中",
  loading: "装载模型",
  downloading: "下载模型",
  ready: "准备就绪",
  conditioning: "条件编码",
  sampling: "采样中",
  generating: "生成中",
  decoding: "图像解码",
  saving: "写入结果",
  completed: "已完成",
};

let activeJobId = null;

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

function beginJobUi({ kind, title, detail, previewChannel = null }) {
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

function endJobUi() {
  el.jobBanner.hidden = true;
  hidePreview();
  el.jobFill.classList.remove("indeterminate");
  el.jobFill.style.width = "0%";
  el.cancelJob.hidden = true;
  el.cancelJob.disabled = false;
  el.cancelJob.textContent = "停止";
  activeJobId = null;
  state.busy = false;
  state.jobKind = null;
  syncControls();
  document.dispatchEvent(new CustomEvent("job-state-change"));
}

async function finishGeneration(jobId) {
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

async function finishLoad(jobId, label = "") {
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

function handleGenerationError(error, jobId) {
  const timeout = error.name === "AbortError" || error.name === "TimeoutError";
  const detail = timeout ? "请求超过十五分钟，已终止" : String(error.message || "后端生成失败");
  setStatus("生成失败", detail);
  showToast("生成失败", { detail, kind: "error", timeout: 12000 });
  if (jobId !== null) {
    void postJson(`/api/cancel/${jobId}`, {}).catch(() => {});
  }
}

export async function generate() {
  if (state.busy) {
    return;
  }
  if (state.loraChecking) {
    setStatus("正在确认 LoRA 支持", "当前模型还在核对已选 LoRA，稍候再生成");
    return;
  }

  let payload;
  try {
    payload = await buildRequest();
  } catch (error) {
    const detail = String(error.message || "参数不完整");
    setStatus("参数不完整", detail);
    showToast("无法开始生成", { detail, kind: "error", timeout: 12000 });
    return;
  }

  const preset = currentPreset();
  beginJobUi({
    kind: "generate",
    title: `正在${MODES[state.mode].label}`,
    detail: "正在提交作业",
    previewChannel: preset?.channel ?? null,
  });
  el.cancelJob.hidden = true;
  el.generate.disabled = true;
  el.generate.textContent = "提交中…";
  el.generate.classList.remove("stop-mode");

  let jobId = null;
  try {
    const submitted = await postJson("/api/generate", payload);
    jobId = submitted.jobId;
    activeJobId = jobId;
    el.cancelJob.hidden = false;
    syncControls();
    await finishGeneration(jobId);
  } catch (error) {
    handleGenerationError(error, jobId);
  } finally {
    endJobUi();
  }
  await refreshStatus();
}

export async function cancelCurrent() {
  if (activeJobId === null) {
    return;
  }
  el.cancelJob.disabled = true;
  el.cancelJob.textContent = "停止中…";
  el.generate.disabled = true;
  el.generate.textContent = "停止中…";
  el.generate.classList.remove("stop-mode");
  setStatus("正在停止", state.jobKind === "load" ? "等待引擎结束装载" : "等待后端结束采样");
  try {
    await postJson(`/api/cancel/${activeJobId}`, {});
  } catch (error) {
    el.cancelJob.disabled = false;
    el.cancelJob.textContent = "停止";
    syncControls();
    setStatus("停止失败", error.message);
  }
}

// 单独装载模型的作业；装载期间同样可以停止。
export async function loadPresetModel(preset, channel) {
  if (preset === null) {
    throw new Error("请先选择模型");
  }
  if (state.busy) {
    return;
  }
  hidePreview();
  beginJobUi({
    kind: "load",
    title: `正在装载 ${preset.label}`,
    detail: "读取权重并上传显存",
  });
  el.cancelJob.hidden = true;
  el.generate.disabled = true;
  el.generate.textContent = "提交中…";
  el.generate.classList.remove("stop-mode");
  let jobId = null;
  try {
    const submitted = await postJson("/api/load", { preset: preset.id, channel });
    jobId = submitted.jobId;
    activeJobId = jobId;
    el.cancelJob.hidden = false;
    syncControls();
    await finishLoad(jobId, preset.label);
  } catch (error) {
    const detail = String(error.message || "模型装载失败");
    setStatus("装载失败", detail);
    showToast("模型装载失败", { detail, kind: "error", timeout: 12000 });
    if (jobId !== null) {
      void postJson(`/api/cancel/${jobId}`, {}).catch(() => {});
    }
  } finally {
    endJobUi();
    await refreshStatus();
  }
}

export async function loadModelById(presetId, channel) {
  const preset = state.catalog.presets.find((item) => item.id === presetId) ?? null;
  if (preset === null) {
    throw new Error("模型不存在");
  }
  await loadPresetModel(preset, channel);
}

// 页面刷新后接回仍在运行的作业。
export async function recoverActiveJob() {
  if (state.busy) {
    return false;
  }
  let payload;
  try {
    payload = await getJson("/api/jobs/active");
  } catch {
    return false;
  }
  const job = payload.job;
  if (job === null || job === undefined || job.status !== "running") {
    return false;
  }

  activeJobId = job.id;
  beginJobUi({
    kind: job.kind,
    title: job.kind === "load" ? "继续装载模型" : "继续生成",
    detail: "已恢复刷新前的作业",
    previewChannel: job.backend,
  });
  el.cancelJob.hidden = job.kind !== "generate" && job.kind !== "load";
  setStatus(
    job.kind === "load" ? "正在装载模型" : "正在生成",
    "已恢复刷新前的作业",
  );
  try {
    if (job.kind === "load") {
      await finishLoad(job.id);
    } else {
      await finishGeneration(job.id);
    }
  } catch (error) {
    setStatus(job.kind === "load" ? "装载失败" : "生成失败", error.message);
  } finally {
    endJobUi();
  }
  return true;
}
