// 生成结果视图：元数据归一化、行记录映射与对外 JSON 结构。
//
// 输出只包含文本元数据与媒体索引；图片和视频通过独立接口读取。

function timingMs(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function normalizedSegment(value) {
  if (value === null || typeof value !== "object") {
    return null;
  }
  const stage = typeof value.stage === "string" ? value.stage.trim() : "";
  const duration = timingMs(value.durationMs);
  if (stage === "" || duration <= 0) {
    return null;
  }
  return { stage, durationMs: duration };
}

// 校验时间线片段并补齐不足的总时长。
export function normalizeTimings(value, totalMs) {
  if (value === null || typeof value !== "object" || !Array.isArray(value.segments)) {
    throw new Error("生成时间线格式不正确");
  }
  const total = timingMs(totalMs);
  const segments = [];
  for (const item of value.segments) {
    const segment = normalizedSegment(item);
    if (segment !== null) {
      segments.push(segment);
    }
  }
  let measured = segments.reduce((sum, segment) => sum + segment.durationMs, 0);
  if (measured < total) {
    const remainder = total - measured;
    const last = segments.at(-1);
    if (last?.stage === "saving") {
      last.durationMs += remainder;
    } else {
      segments.push({ stage: "saving", durationMs: remainder });
    }
    measured = total;
  }
  return {
    total: Math.max(total, measured),
    segments,
  };
}

function parseTimings(value) {
  if (typeof value !== "string" || value === "" || value === "{}") {
    return null;
  }
  try {
    const parsed = JSON.parse(value);
    return normalizeTimings(parsed, parsed?.total);
  } catch {
    return null;
  }
}

export function normalizeOptions(options) {
  return {
    prompt: typeof options.prompt === "string" ? options.prompt : "",
    negativePrompt: typeof options.negativePrompt === "string" ? options.negativePrompt : "",
    width: Number(options.width) || 0,
    height: Number(options.height) || 0,
    steps: Number(options.steps) || 0,
    cfgScale: Number(options.cfgScale) || 0,
    seed: Number(options.seed) || 0,
    seedMode: options.seedMode === "random" ? "random" : "fixed",
    sampler: typeof options.sampler === "string" ? options.sampler : "",
    scheduler: typeof options.scheduler === "string" ? options.scheduler : "",
    batchSize: Number(options.batchSize) || 1,
    strength: Number(options.strength) || 0,
    mode: typeof options.mode === "string" ? options.mode : "generations",
    referenceCount: Array.isArray(options.references) ? options.references.length : 0,
    hasMask: typeof options.mask === "string" && options.mask !== "",
    autoNsfw: options.autoNsfw !== false,
    loras: Array.isArray(options.loras)
      ? options.loras.map((item) => ({
          id: typeof item.id === "string" ? item.id : "",
          file: typeof item.file === "string" ? item.file : "",
          label: typeof item.label === "string" ? item.label : "",
          trigger: typeof item.trigger === "string" ? item.trigger : "",
          weight: Number(item.weight) || 1,
        }))
      : [],
  };
}

function publicImage(id, image, index) {
  return {
    index,
    kind: "image",
    url: `/api/results/${id}/image/${index}`,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    mime: image.mime,
  };
}

function publicVideo(id, video, index) {
  return {
    index,
    kind: "video",
    url: `/api/results/${id}/video/${index}`,
    width: video.width,
    height: video.height,
    bytes: video.bytes,
    mime: video.mime,
  };
}

export function resultView(result) {
  const videos = Array.isArray(result.videos) ? result.videos : [];
  const media = [
    ...result.images.map((image, index) => publicImage(result.id, image, index)),
    ...videos.map((video, index) => publicVideo(result.id, video, index)),
  ];
  return {
    id: result.id,
    nodeId: result.nodeId ?? "local",
    createdAt: result.createdAt,
    finishedAt: result.finishedAt,
    durationMs: result.durationMs,
    timings: result.timings ?? null,
    channel: result.channel,
    channelLabel: result.channelLabel,
    presetId: result.presetId,
    presetLabel: result.presetLabel,
    recipe: result.recipe,
    mode: result.mode,
    modeLabel: result.modeLabel,
    prompt: result.prompt,
    negativePrompt: result.negativePrompt,
    width: result.width,
    height: result.height,
    steps: result.steps,
    cfgScale: result.cfgScale,
    seed: result.seed,
    seedMode: result.seedMode,
    sampler: result.sampler,
    scheduler: result.scheduler,
    batchSize: result.batchSize,
    strength: result.strength,
    referenceCount: result.referenceCount,
    hasMask: result.hasMask,
    loras: result.loras,
    favorite: result.favorite === true,
    nsfw: result.nsfw === true,
    private: result.private === true,
    imageCount: media.length,
    imageFileCount: result.images.length,
    videoCount: videos.length,
    images: media,
  };
}

export function rowToResult(row, media) {
  const images = [];
  const videos = [];
  for (const item of media) {
    const value = {
      kind: item.kind,
      file: item.file,
      mime: item.mime,
      width: item.width,
      height: item.height,
      bytes: item.bytes,
      sha256: item.sha256,
    };
    if (item.kind === "video") {
      videos.push(value);
    } else {
      images.push(value);
    }
  }
  return {
    id: row.id,
    nodeId: row.node_id ?? "local",
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms,
    timings: parseTimings(row.timings),
    channel: row.channel,
    channelLabel: row.channel_label,
    presetId: row.preset_id,
    presetLabel: row.preset_label,
    recipe: row.recipe,
    mode: row.mode,
    modeLabel: row.mode_label,
    prompt: row.prompt,
    negativePrompt: row.negative_prompt,
    width: row.width,
    height: row.height,
    steps: row.steps,
    cfgScale: row.cfg_scale,
    seed: row.seed,
    seedMode: row.seed_mode,
    sampler: row.sampler,
    scheduler: row.scheduler,
    batchSize: row.batch_size,
    strength: row.strength,
    referenceCount: row.reference_count,
    hasMask: row.has_mask === 1,
    loras: JSON.parse(row.loras),
    favorite: row.favorite === 1,
    nsfw: row.nsfw === 1,
    private: row.private === 1,
    images,
    videos,
  };
}
