// 参考图列表：添加、移除、排序与模式回落。
import { setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import { syncChannel } from "../catalog.js";
import { resetMask } from "../mask.js";
import { renderReferences } from "./render.js";


const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;

const MAX_REFERENCE_EDGE = 2048;
const DEFAULT_REFERENCE_LIMIT = 10;
const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function referenceLimit() {
  const preset = currentPreset();
  return preset === null ? DEFAULT_REFERENCE_LIMIT : preset.referenceLimit;
}

function revokeReference(item) {
  if (item.url.startsWith("blob:")) {
    URL.revokeObjectURL(item.url);
  }
}

// 参考图全部移除后回到文生图；必须依赖参考图的模型保持图生图并提示。
function settleModeAfterReferences() {
  const preset = currentPreset();
  if (state.references.length > 0) {
    return;
  }
  const next = preset?.requiresReference === true ? "edits" : "generations";
  if (state.mode !== next) {
    state.mode = next;
    writeSettings();
  }
}

export function addReferences(files) {
  const preset = currentPreset();
  const limit = referenceLimit();
  if (limit === 0) {
    setStatus("当前模型不支持参考图", preset?.label ?? "请先选择支持图生图的模型");
    return;
  }
  const room = Math.max(0, limit - state.references.length);
  if (room === 0) {
    setStatus("参考图数量已满", `当前模型最多接收 ${limit} 张参考图`);
    return;
  }

  let rejectedType = 0;
  let rejectedSize = 0;
  let rejectedLimit = 0;
  const accepted = [];
  for (const file of files) {
    if (!ACCEPTED_TYPES.has(file.type)) {
      rejectedType += 1;
      continue;
    }
    if (file.size > MAX_REFERENCE_BYTES) {
      rejectedSize += 1;
      continue;
    }
    if (accepted.length >= room) {
      rejectedLimit += 1;
      continue;
    }
    accepted.push({
      blob: file,
      url: URL.createObjectURL(file),
      width: 0,
      height: 0,
      bytes: file.size,
      preparedCache: null,
    });
  }

  if (accepted.length === 0) {
    const reasons = [];
    if (rejectedType > 0) {
      reasons.push(`${rejectedType} 张格式不支持`);
    }
    if (rejectedSize > 0) {
      reasons.push(`${rejectedSize} 张超过 40 MB`);
    }
    if (rejectedLimit > 0) {
      reasons.push(`${rejectedLimit} 张超过数量上限`);
    }
    setStatus("没有加入参考图", reasons.join("，") || `当前模型最多接收 ${limit} 张参考图`);
    return;
  }

  state.references.push(...accepted);
  if (state.mode === "generations" || (state.mode === "inpaint" && preset?.mask !== true)) {
    state.mode = "edits";
    writeSettings();
  }
  renderReferences();
  void syncChannel();
  const skipped = rejectedType + rejectedSize + rejectedLimit;
  setStatus(
    `已加入 ${accepted.length} 张参考图`,
    skipped === 0
      ? `${state.references.length} / ${limit} 张，第一张作为图生图底图`
      : `已忽略 ${skipped} 张；${state.references.length} / ${limit} 张`,
  );
}

export function clearReferences() {
  if (state.references.length === 0) {
    return;
  }
  for (const item of state.references) {
    revokeReference(item);
  }
  state.references = [];
  resetMask();
  settleModeAfterReferences();
  renderReferences();
  void syncChannel();
}

export function removeReference(index) {
  const [removed] = state.references.splice(index, 1);
  if (removed === undefined) {
    return;
  }
  revokeReference(removed);
  if (index === 0) {
    resetMask();
  }
  settleModeAfterReferences();
  renderReferences();
  void syncChannel();
}

export function moveReference(from, to) {
  if (from === to || from < 0 || to < 0 || from >= state.references.length || to >= state.references.length) {
    return;
  }
  const [item] = state.references.splice(from, 1);
  state.references.splice(to, 0, item);
  if (from === 0 || to === 0) {
    resetMask();
  }
  renderReferences();
  void syncChannel();
}

// 把某张参考图提到第一位，第一张是图生图的底图。
export function promoteReference(index) {
  moveReference(index, 0);
}
