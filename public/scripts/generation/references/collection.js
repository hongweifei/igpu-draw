// 参考图集合操作：校验、添加、移除、排序与模式回落。
//
// 本模块只修改状态与本地存储，不触碰渲染；界面入口在 ./actions.js 与 ./render.js。

import { setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import { resetMask } from "../mask.js";

const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;
const DEFAULT_REFERENCE_LIMIT = 10;
const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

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

// 返回是否实际加入了参考图；提示消息直接写入状态栏。
export function addReferences(files) {
  const preset = currentPreset();
  const limit = referenceLimit();
  if (limit === 0) {
    setStatus("当前模型不支持参考图", preset?.label ?? "请先选择支持图生图的模型");
    return false;
  }
  const room = Math.max(0, limit - state.references.length);
  if (room === 0) {
    setStatus("参考图数量已满", `当前模型最多接收 ${limit} 张参考图`);
    return false;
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
    return false;
  }

  state.references.push(...accepted);
  if (state.mode === "generations" || (state.mode === "inpaint" && preset?.mask !== true)) {
    state.mode = "edits";
    writeSettings();
  }
  const skipped = rejectedType + rejectedSize + rejectedLimit;
  setStatus(
    `已加入 ${accepted.length} 张参考图`,
    skipped === 0
      ? `${state.references.length} / ${limit} 张，第一张作为图生图底图`
      : `已忽略 ${skipped} 张；${state.references.length} / ${limit} 张`,
  );
  return true;
}

export function clearReferences() {
  if (state.references.length === 0) {
    return false;
  }
  for (const item of state.references) {
    revokeReference(item);
  }
  state.references = [];
  resetMask();
  settleModeAfterReferences();
  return true;
}

export function removeReference(index) {
  const [removed] = state.references.splice(index, 1);
  if (removed === undefined) {
    return false;
  }
  revokeReference(removed);
  if (index === 0) {
    resetMask();
  }
  settleModeAfterReferences();
  return true;
}

export function moveReference(from, to) {
  if (from === to || from < 0 || to < 0 || from >= state.references.length || to >= state.references.length) {
    return false;
  }
  const [item] = state.references.splice(from, 1);
  state.references.splice(to, 0, item);
  if (from === 0 || to === 0) {
    resetMask();
  }
  return true;
}

// 把某张参考图提到第一位，第一张是图生图的底图。
export function promoteReference(index) {
  return moveReference(index, 0);
}
