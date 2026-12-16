// 参考图尺寸匹配与请求用的 base64 列表。
import { blobToBase64, el, setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import { syncUi } from "../catalog/sync.js";

const MAX_REFERENCE_EDGE = 2048;

function closestAllowedSize(preset, width, height) {

  const target = width / height;
  let best = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const size of preset.sizes) {
    const [candidateWidth, candidateHeight] = size.split("x").map(Number);
    if (!Number.isInteger(candidateWidth) || !Number.isInteger(candidateHeight) || candidateHeight <= 0) {
      continue;
    }
    const score = Math.abs(Math.log(candidateWidth / candidateHeight / target));
    if (score < bestScore) {
      best = [candidateWidth, candidateHeight];
      bestScore = score;
    }
  }
  return best;
}

// 把输出尺寸设成第一张参考图的比例，避免图生图时拉伸变形。
export function matchReferenceSize() {
  const preset = currentPreset();
  const first = state.references[0];
  if (preset === null || first === undefined) {
    setStatus("还没有参考图", "先加入一张图片再匹配尺寸");
    return;
  }
  if (preset.upscale === true) {
    setStatus("放大模型固定为正方形输出", "选择 512 到 2048 的正方形尺寸");
    return;
  }
  if (first.width <= 0 || first.height <= 0) {
    setStatus("参考图正在读取", "图片尺寸可用后再试");
    return;
  }

  let width = first.width;
  let height = first.height;
  if (preset.fixedSize === true) {
    width = preset.width;
    height = preset.height;
  } else if (Array.isArray(preset.sizes) && preset.sizes.length > 0) {
    const matched = closestAllowedSize(preset, width, height);
    if (matched !== null) {
      [width, height] = matched;
    }
  } else {
    const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
    const minimum = Math.max(1, Number(preset.minSize) || 64);
    const maximum = Math.max(minimum, Number(preset.maxSize) || Math.max(width, height));
    let scale = Math.min(1, maximum / Math.max(width, height));
    if (Math.max(width, height) * scale < minimum) {
      scale = minimum / Math.max(width, height);
    }
    const align = (value) => Math.min(maximum, Math.max(minimum, Math.round((value * scale) / multiple) * multiple));
    width = align(width);
    height = align(height);
  }

  el.width.value = String(width);
  el.height.value = String(height);
  syncUi();
  writeSettings();
  setStatus("已匹配参考图尺寸", `${width} × ${height}`);
}

const TOKEN_BLOCK = 16;

function blockCount(width, height) {
  return Math.max(1, Math.ceil(width / TOKEN_BLOCK)) * Math.max(1, Math.ceil(height / TOKEN_BLOCK));
}

function scaledDimensions(width, height, scale) {
  const edgeScale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(width, height));
  const nextScale = edgeScale * scale;
  return {
    width: Math.max(TOKEN_BLOCK, Math.floor((width * nextScale) / TOKEN_BLOCK) * TOKEN_BLOCK),
    height: Math.max(TOKEN_BLOCK, Math.floor((height * nextScale) / TOKEN_BLOCK) * TOKEN_BLOCK),
  };
}

async function ensureDimensions(item) {
  if (item.width > 0 && item.height > 0) {
    return;
  }
  const bitmap = await createImageBitmap(item.blob);
  item.width = bitmap.width;
  item.height = bitmap.height;
  bitmap.close();
}

// VigenFlow 的编辑 worker 按 16 × 16 像素块计算参考图预算。
// 多图超过预算时统一缩小，避免服务端直接拒绝整次请求。
async function referenceBudgetScale(preset) {
  const budget = Number(preset?.referenceTokenLimit) || 0;
  if (budget <= 0 || state.references.length === 0) {
    return 1;
  }
  for (const item of state.references) {
    await ensureDimensions(item);
  }
  let scale = 1;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let tokens = 0;
    for (const item of state.references) {
      const dimensions = scaledDimensions(item.width, item.height, scale);
      tokens += blockCount(dimensions.width, dimensions.height);
    }
    if (tokens <= budget) {
      return scale;
    }
    scale = Math.min(1, Math.sqrt(budget / tokens) * 0.98);
  }
  return Math.max(0.05, scale);
}

async function preparedBase64(item, preset, budgetScale) {
  if (item.preparedCache?.budgetScale === budgetScale) {
    return item.preparedCache.data;
  }
  const bitmap = await createImageBitmap(item.blob);
  try {
    let width = bitmap.width;
    let height = bitmap.height;
    let scale = Math.min(1, MAX_REFERENCE_EDGE / Math.max(width, height)) * budgetScale;
    if (Number(preset?.referenceTokenLimit) > 0) {
      width = Math.max(TOKEN_BLOCK, Math.floor((width * scale) / TOKEN_BLOCK) * TOKEN_BLOCK);
      height = Math.max(TOKEN_BLOCK, Math.floor((height * scale) / TOKEN_BLOCK) * TOKEN_BLOCK);
    } else {
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const key = `${width}x${height}`;
    if (item.preparedCache?.key === key) {
      return item.preparedCache.data;
    }
    if (scale >= 1) {
      const data = await blobToBase64(item.blob);
      item.preparedCache = { key, data, budgetScale };
      return data;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("无法创建参考图缩放画布");
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    const type = item.blob.type === "image/png" || item.blob.type === "image/webp" ? "image/png" : "image/jpeg";
    const dataUrl = canvas.toDataURL(type, type === "image/jpeg" ? 0.92 : undefined);
    const data = dataUrl.split(",")[1] ?? "";
    item.preparedCache = { key, data, budgetScale };
    return data;
  } finally {
    bitmap.close();
  }
}

// 请求用的 base64 列表。长边超过 2048 或超出模型参考图预算时先缩小。
export async function referenceBase64List() {
  const preset = currentPreset();
  const budgetScale = await referenceBudgetScale(preset);
  const encoded = [];
  for (const item of state.references) {
    const data = await preparedBase64(item, preset, budgetScale);
    if (data === "") {
      throw new Error("参考图无法读取");
    }
    encoded.push(data);
  }
  return encoded;
}
