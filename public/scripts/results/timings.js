// 生成阶段与结果时间线：作业进度和结果详情共用的标签与展示格式。

export const TIMING_LABELS = {
  queued: "排队",
  downloading: "下载",
  loading: "模型加载",
  preparing: "准备采样",
  prompting: "生成提示词",
  conditioning: "提示词编码",
  sampling: "采样",
  generating: "生成",
  postprocessing: "后处理",
  upscaling: "放大",
  cutting: "分段",
  encoding: "编码",
  decoding: "图像解码",
  saving: "保存",
};

export const STAGE_LABELS = {
  queued: "排队中",
  downloading: "下载模型",
  loading: "装载模型",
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

export function stageLabel(stage) {
  return STAGE_LABELS[stage] ?? stage ?? "处理中";
}

export function timingLabel(stage) {
  return TIMING_LABELS[stage] ?? stageLabel(stage);
}

export function timingSegments(timings) {
  if (timings === null || typeof timings !== "object" || !Array.isArray(timings.segments)) {
    return [];
  }
  const segments = [];
  for (const item of timings.segments) {
    if (item === null || typeof item !== "object" || typeof item.stage !== "string") {
      continue;
    }
    const durationMs = Number(item.durationMs);
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      continue;
    }
    segments.push({
      stage: item.stage,
      label: timingLabel(item.stage),
      durationMs,
    });
  }
  return segments;
}

export function formatTimingDuration(value) {
  const durationMs = Number(value);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "";
  }
  if (durationMs >= 1000) {
    return `${(durationMs / 1000).toFixed(1)} 秒`;
  }
  return `${Math.max(1, Math.round(durationMs))} 毫秒`;
}

export function timingSummary(timings) {
  const groups = new Map();
  for (const segment of timingSegments(timings)) {
    const group = groups.get(segment.stage);
    if (group === undefined) {
      groups.set(segment.stage, { label: segment.label, durationMs: segment.durationMs });
    } else {
      group.durationMs += segment.durationMs;
    }
  }
  return [...groups.values()]
    .filter((item) => item.durationMs >= 50)
    .map((item) => `${item.label} ${formatTimingDuration(item.durationMs)}`)
    .join(" · ");
}
