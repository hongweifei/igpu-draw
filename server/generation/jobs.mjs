// 生成作业的记录与生命周期。
//
// 一次作业由后端在执行过程中报告阶段、进度与预览；作业结束后保留结果与错误，
// 供界面轮询。取消作业先标记状态，再调用后端注册的取消回调。

import { randomUUID } from "node:crypto";
import { currentScope, scopeKey } from "../core/scopes.mjs";
import { deleteResult } from "../results/index.mjs";
import { detectOptionsNsfw, saveGeneration } from "../results/save.mjs";

const jobs = new Map();
const MAX_FINISHED_JOBS = 40;
const MAX_PREVIEW_FRAMES = 16;
const STAGE_ALIASES = new Map([["ready", "loading"]]);

function timingStage(stage) {
  return STAGE_ALIASES.get(stage) ?? stage;
}

function advanceTimings(job, stage, now = Date.now()) {
  if (typeof stage !== "string" || stage === "") {
    return;
  }
  const next = timingStage(stage);
  if (next === job.timingStage) {
    return;
  }
  const duration = Math.max(0, now - job.timingStarted);
  if (duration > 0) {
    job.timingSegments.push({ stage: job.timingStage, durationMs: duration });
  }
  job.timingStage = next;
  job.timingStarted = now;
}

function timingSnapshot(job, now = Date.now()) {
  const segments = job.timingSegments.slice();
  const current = Math.max(0, now - job.timingStarted);
  if (current > 0) {
    segments.push({ stage: job.timingStage, durationMs: current });
  }
  return {
    total: Math.max(0, now - job.started),
    segments,
  };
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
  const started = Date.now();
  const nsfw = kind === "generate"
    && options !== null
    && typeof options === "object"
    && detectOptionsNsfw(options);
  const job = {
    id: randomUUID(),
    scopeKey: scopeKey(scope),
    kind,
    channel,
    nodeId: nodeId ?? preset.nodeId ?? "local",
    transient: !persist,
    recipe: preset.recipe,
    nsfw,
    status: "running",
    error: null,
    progress: { stage: "queued", completed: 0, total: options.steps ?? 1, detail: "" },
    previews: [],
    previewVersion: 0,
    images: [],
    videos: [],
    result: null,
    timings: null,
    timingSegments: [],
    timingStage: "queued",
    timingStarted: started,
    started,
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
      job.previewVersion += 1;
      job.previews.push({ version: job.previewVersion, mime, data: base64 });
      if (job.previews.length > MAX_PREVIEW_FRAMES) {
        job.previews.shift();
      }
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
        const saved = await saveGeneration({
          channel: job.channel,
          nodeId: job.nodeId,
          preset,
          options,
          images,
          videos,
          started: job.started,
          timings: (completedAt) => timingSnapshot(job, completedAt),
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
      job.previews = [];
      job.status = "completed";
      pruneFinishedJobs(job.id);
    })
    .catch((error) => {
      if (job.cancelled) {
        return;
      }
      job.timings = timingSnapshot(job);
      job.previews = [];
      job.status = "failed";
      job.error = error.message;
      pruneFinishedJobs(job.id);
    });

  return { jobId: job.id };
}

export function jobView(id, sincePreview = null, { previews = true } = {}) {
  const job = requireJob(id);
  const version = sincePreview === null || sincePreview === "" ? null : Number(sincePreview);
  const since = version !== null && Number.isFinite(version) ? version : Number.NEGATIVE_INFINITY;
  return {
    id: job.id,
    kind: job.kind,
    nodeId: job.nodeId,
    status: job.status,
    error: job.error,
    backend: job.channel,
    recipe: job.recipe,
    nsfw: job.nsfw === true,
    progress: { ...job.progress, elapsedMs: Date.now() - job.started },
    timings: job.status === "running" ? timingSnapshot(job) : job.timings,
    previews: previews
      ? job.previews
          .filter((item) => item.version > since)
          .map((item) => ({ version: item.version, mime: item.mime, data: item.data }))
      : [],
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
  return active === null ? null : jobView(active.id, null, { previews: false });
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
    job.previews = [];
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