// 作业提交、取消、模型装载与刷新恢复。
import { getJson, postJson } from "../../core/api.js";
import { el, setStatus } from "../../core/dom.js";
import { showToast } from "../../core/toast.js";
import { MODES, currentPreset, state } from "../../core/store.js";
import { buildRequest } from "../params.js";
import { hidePreview } from "../preview.js";
import { refreshStatus } from "../status.js";
import { syncControls } from "../catalog/controls.js";
import {
  beginJobUi,
  endJobUi,
  finishGeneration,
  finishLoad,
  handleGenerationError,
} from "./job.js";
import { activeJobId, setActiveJobId } from "./state.js";

export async function generate(options = {}) {
  const onSubmitted = typeof options?.onSubmitted === "function" ? options.onSubmitted : null;
  if (state.busy) {
    return { ok: false, error: "当前有作业正在运行" };
  }
  if (state.loraChecking) {
    setStatus("正在确认 LoRA 支持", "当前模型还在核对已选 LoRA，稍候再生成");
    return { ok: false, error: "正在确认 LoRA 支持，请稍候再生成" };
  }

  let payload;
  try {
    payload = await buildRequest();
  } catch (error) {
    const detail = String(error.message || "参数不完整");
    setStatus("参数不完整", detail);
    showToast("无法开始生成", { detail, kind: "error", timeout: 12000 });
    return { ok: false, error: detail };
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
  let outcome = { ok: false, error: "生成失败" };
  try {
    const submitted = await postJson("/api/generate", payload);
    jobId = submitted.jobId;
    setActiveJobId(jobId);
    el.cancelJob.hidden = false;
    syncControls();
    if (onSubmitted !== null) {
      try {
        onSubmitted(jobId);
      } catch {
        // 回调异常不影响已经提交的生成作业。
      }
    }
    const job = await finishGeneration(jobId);
    if (job.status === "completed") {
      outcome = { ok: true, result: job.result };
    } else if (job.status === "cancelled") {
      outcome = { ok: false, cancelled: true, error: "已停止生成" };
    } else {
      outcome = { ok: false, error: job.error ?? "后端生成失败" };
    }
  } catch (error) {
    handleGenerationError(error, jobId);
    outcome = { ok: false, error: String(error.message || "后端生成失败") };
  } finally {
    endJobUi();
  }
  await refreshStatus();
  return outcome;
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
async function loadPresetModel(preset, channel) {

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
    setActiveJobId(jobId);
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

  setActiveJobId(job.id);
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
  // 接回作业后立即返回，避免启动遮罩等待整个生成或装载过程结束。
  void followRecoveredJob(job);
  return true;
}

async function followRecoveredJob(job) {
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
}
