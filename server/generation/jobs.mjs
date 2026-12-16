// 生成作业的记录与生命周期。
//
// 一次作业由后端在执行过程中报告阶段、进度与预览；作业结束后保留结果与错误，
// 供界面轮询。取消作业先标记状态，再调用后端注册的取消回调。

import { randomUUID } from "node:crypto";
import { currentScope, scopeKey } from "../core/scopes.mjs";
import { deleteResult } from "../results/index.mjs";
import { saveGeneration } from "../results/save.mjs";

const jobs = new Map();
const MAX_FINISHED_JOBS = 40;
const LOADING_STAGES = new Set(["loading", "ready"]);
const DOWNLOADING_STAGES = new Set(["downloading"]);
const QUEUED_STAGES = new Set(["queued"]);
const SAVING_STAGES = new Set(["saving"]);

function stageGroup(stage) {
  if (QUEUED_STAGES.has(stage)) {
    return "queued";
  }
  if (LOADING_STAGES.has(stage)) {
    return "loading";
  }
  if (DOWNLOADING_STAGES.has(stage)) {
    return "downloading";
  }
  if (SAVING_STAGES.has(stage)) {
    return "saving";
  }
  return "generating";
}

function advanceTimings(job, stage, now = Date.now()) {
  if (typeof stage !== "string" || stage === "" || stage === job.timingStage) {
    return;
  }
  job.timings[stageGroup(job.timingStage)] += Math.max(0, now - job.timingStarted);
  job.timingStarted = now;
  job.timingStage = stage;
}

function timingSnapshot(job, now = Date.now()) {
  const timings = { ...job.timings };
  timings[stageGroup(job.timingStage)] += Math.max(0, now - job.timingStarted);
  timings.total = Math.max(0, now - job.started);
  return timings;
}

function pruneFinishedJobs(keepId = null) {
  if (jobs.size <= MAX_FINISHED_JOBS) {
    return;
  }
  const finished = [...jobs.values()]
    .filter((job) => job.status !== "running" && job.id !== keepId)
    .sort((left, right) => left.started - right.started);
  for (const job of finished) {
    if (jobs.size <= MAX_FINISHED_JOBS) {
      break;
    }
    jobs.delete(job.id);
  }
}

function requireJob(id) {
  const job = jobs.get(id);
  if (job === undefined || job.scopeKey !== scopeKey(currentScope())) {
    throw new Error("作业不存在");
  }
  return job;
}

export function startJob({ kind, channel, preset, options, run, persist = true, nodeId = null }) {
  const scope = currentScope();
  const job = {
    id: randomUUID(),
    scopeKey: scopeKey(scope),
    kind,
    channel,
    nodeId: nodeId ?? preset.nodeId ?? "local",
    transient: !persist,
    recipe: preset.recipe,
    status: "running",
    error: null,
    progress: { stage: "queued", completed: 0, total: options.steps ?? 1, detail: "" },
    preview: null,
    previewMime: "image/png",
    previewVersion: 0,
    images: [],
    videos: [],
    result: null,
    timings: { queued: 0, downloading: 0, loading: 0, generating: 0, saving: 0 },
    timingStage: "queued",
    timingStarted: Date.now(),
    started: Date.now(),
    cancelled: false,
    cancelHandler: null,
  };
  jobs.set(job.id, job);

  const context = {
    transient: !persist,
    get cancelled() {
      return job.cancelled;
    },
    progress(update) {
      if (typeof update.stage === "string") {
        advanceTimings(job, update.stage);
      }
      job.progress = { ...job.progress, ...update };
    },
    preview(base64, mime = "image/png") {
      if (typeof base64 !== "string" || base64 === "") {
        return;
      }
      job.preview = base64;
      job.previewMime = mime;
      job.previewVersion += 1;
    },
    external(id, cancel) {
      job.cancelHandler = cancel;
      job.externalJobId = id;
    },
  };

  Promise.resolve()
    .then(() => run(context))
    .then(async (result) => {
      if (job.cancelled) {
        return;
      }
      const images = result?.images ?? [];
      const videos = result?.videos ?? [];
      if (job.kind === "generate" && persist && (images.length > 0 || videos.length > 0)) {
        job.progress = { ...job.progress, stage: "saving" };
        advanceTimings(job, "saving");
        const timings = timingSnapshot(job);
        const saved = await saveGeneration({
          channel: job.channel,
          nodeId: job.nodeId,
          preset,
          options,
          images,
          videos,
          started: job.started,
          finished: Date.now(),
          timings,
        }, scope);
        if (job.cancelled) {
          await deleteResult(saved.id, scope).catch(() => {});
          return;
        }
        job.result = saved;
        job.images = [];
        job.videos = [];
      } else {
        job.images = images;
        job.videos = videos;
      }
      job.timings = job.result?.timings ?? timingSnapshot(job);
      job.preview = null;
      job.status = "completed";
      pruneFinishedJobs(job.id);
    })
    .catch((error) => {
      if (job.cancelled) {
        return;
      }
      job.timings = timingSnapshot(job);
      job.preview = null;
      job.status = "failed";
      job.error = error.message;
      pruneFinishedJobs(job.id);
    });

  return { jobId: job.id };
}

export function jobView(id, sincePreview = null) {
  const job = requireJob(id);
  const version = sincePreview === null || sincePreview === "" ? null : Number(sincePreview);
  const includePreview = version === null || !Number.isFinite(version) || version !== job.previewVersion;
  return {
    id: job.id,
    kind: job.kind,
    nodeId: job.nodeId,
    status: job.status,
    error: job.error,
    backend: job.channel,
    recipe: job.recipe,
    progress: { ...job.progress, elapsedMs: Date.now() - job.started },
    timings: job.status === "running" ? timingSnapshot(job) : job.timings,
    preview: includePreview ? job.preview : null,
    previewMime: job.previewMime,
    previewVersion: job.previewVersion,
    images: job.images,
    videos: job.videos,
    result: job.result,
  };
}

export function activeJobView() {
  const activeScope = scopeKey(currentScope());
  let active = null;
  for (const job of jobs.values()) {
    if (job.status !== "running" || job.scopeKey !== activeScope) {
      continue;
    }
    if (active === null || job.started > active.started) {
      active = job;
    }
  }
  return active === null ? null : jobView(active.id);
}

export function hasActiveJobForScope(userId) {
  for (const job of jobs.values()) {
    if (job.status === "running" && job.scopeKey === userId) {
      return true;
    }
  }
  return false;
}

export async function cancelJob(id) {
  const job = requireJob(id);
  if (job.status === "running") {
    job.cancelled = true;
    job.preview = null;
    try {
      if (job.cancelHandler !== null) {
        await job.cancelHandler();
      }
    } catch (error) {
      job.error = `停止请求未完成：${error.message}`;
    } finally {
      job.timings = timingSnapshot(job);
      job.status = "cancelled";
      pruneFinishedJobs(job.id);
    }
  }
  return { id, status: job.status };
}