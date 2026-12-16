// 助手参考图操作：从本轮候选附件或当前账号的内容库结果添加，支持移除、排序与清空。

import { setStatus } from "../../core/dom.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import {
  addReferences,
  clearReferences,
  moveReferenceTo,
  removeReferenceAt,
} from "../../generation/references/actions.js";
import { syncUi } from "../../generation/catalog/sync.js";

const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_REFERENCE_BYTES = 40 * 1024 * 1024;

function extensionFor(mime) {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  return "png";
}

function validateIndices(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label}需要是非空整数数组`);
  }
  const seen = new Set();
  for (const item of value) {
    if (!Number.isInteger(item) || item < 0) {
      throw new Error(`${label}中的序号必须是非负整数`);
    }
    if (seen.has(item)) {
      throw new Error(`${label}中存在重复序号 ${item}`);
    }
    seen.add(item);
  }
  return value;
}

function validateFiles(files) {
  for (const file of files) {
    if (!(file instanceof Blob) || !ACCEPTED_TYPES.has(file.type)) {
      throw new Error("参考图只支持 PNG、JPEG 或 WebP 图片");
    }
    if (file.size > MAX_REFERENCE_BYTES) {
      throw new Error("参考图不能超过 40 MB");
    }
  }
}

function modeLabel(mode) {
  return mode === "edits" ? "图生图" : mode === "inpaint" ? "局部重绘" : "文生图";
}

export async function addReferenceFiles(files, options = {}) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("没有可添加的参考图");
  }
  const preset = currentPreset();
  if (preset === null) {
    throw new Error("请先选择图像模型");
  }
  const limit = preset.referenceLimit ?? 0;
  if (limit <= 0) {
    throw new Error(`当前模型 ${preset.label} 不支持参考图`);
  }
  validateFiles(files);
  const existing = options.replace === true ? 0 : state.references.length;
  const room = Math.max(0, limit - existing);
  if (room <= 0) {
    throw new Error(`参考图数量已满（当前模型最多 ${limit} 张），请先移除部分参考图`);
  }
  if (files.length > room) {
    throw new Error(`当前模型最多接收 ${limit} 张参考图，已有 ${existing} 张，最多还能添加 ${room} 张`);
  }
  if (options.replace === true && state.references.length > 0) {
    clearReferences();
  }
  const before = state.references.length;
  const ok = addReferences(files);
  const added = state.references.length - before;
  if (!ok || added !== files.length) {
    throw new Error("添加参考图失败，请检查图片格式与大小");
  }
  if (options.mode === "edits" && state.mode !== "edits") {
    state.mode = "edits";
    writeSettings();
    syncUi();
  } else if (options.mode === "inpaint") {
    if (preset.mask !== true) {
      throw new Error("当前模型不支持局部重绘");
    }
    state.mode = "inpaint";
    writeSettings();
    syncUi();
  }
  const message = `已添加 ${added} 张参考图（${state.references.length} / ${limit}，当前${modeLabel(state.mode)}）`;
  setStatus("已添加参考图", `${state.references.length} / ${limit} 张`);
  return { message };
}

async function fetchResultFile(ref) {
  const id = typeof ref?.id === "string" ? ref.id.trim() : "";
  const index = ref?.index === undefined ? 0 : ref.index;
  if (id === "") {
    throw new Error("结果引用缺少 id");
  }
  if (!Number.isInteger(index) || index < 0) {
    throw new Error("结果图片序号必须是非负整数");
  }
  const response = await fetch(`/api/results/${encodeURIComponent(id)}/image/${index}`);
  if (!response.ok) {
    throw new Error(`结果 ${id} 的图片不存在或不属于当前账号`);
  }
  const blob = await response.blob();
  const mime = blob.type.startsWith("image/") ? blob.type : "image/png";
  const type = ACCEPTED_TYPES.has(mime) ? mime : "image/png";
  return new File([blob], `library-${id}-${index}.${extensionFor(type)}`, { type });
}

export async function addLibraryReferences(refs, options = {}) {
  if (!Array.isArray(refs) || refs.length === 0) {
    throw new Error("缺少要添加的内容库结果");
  }
  for (const ref of refs) {
    if (ref === null || typeof ref !== "object" || typeof ref.id !== "string" || ref.id.trim() === "") {
      throw new Error("内容库结果引用需要包含有效的 id");
    }
    if (ref.index !== undefined && (!Number.isInteger(ref.index) || ref.index < 0)) {
      throw new Error("结果图片序号必须是非负整数");
    }
  }
  const files = [];
  for (const ref of refs) {
    files.push(await fetchResultFile(ref));
  }
  return addReferenceFiles(files, options);
}

export async function addCandidateReferences(indices, candidateImages) {
  const list = validateIndices(indices, "候选图片序号");
  const available = Array.isArray(candidateImages) ? candidateImages : [];
  const files = [];
  for (const index of list) {
    const item = available[index];
    if (item === undefined) {
      throw new Error(`本轮候选图片序号 ${index} 不存在（共 ${available.length} 张）`);
    }
    const file = item.file ?? item;
    if (!(file instanceof Blob) || !file.type.startsWith("image/")) {
      throw new Error(`候选附件 ${index} 不是图片`);
    }
    files.push(file);
  }
  return addReferenceFiles(files);
}

export async function applyReferenceAction(args, context = {}) {
  const action = args.action;
  if (action === "add") {
    if (args.source === "candidates") {
      if (!Array.isArray(args.candidate_indices)) {
        throw new Error("从候选附件添加参考图需要提供 candidate_indices");
      }
      return addCandidateReferences(args.candidate_indices, context.candidateImages);
    }
    if (args.source === "library") {
      if (!Array.isArray(args.result_refs)) {
        throw new Error("从内容库添加参考图需要提供 result_refs");
      }
      return addLibraryReferences(args.result_refs);
    }
    throw new Error("添加参考图需要指定 source（candidates 或 library）");
  }
  if (action === "remove") {
    const indices = validateIndices(args.indices, "参考图序号");
    for (const index of indices) {
      if (index >= state.references.length) {
        throw new Error(`参考图序号 ${index} 超出范围（当前共 ${state.references.length} 张）`);
      }
    }
    const sorted = [...indices].sort((left, right) => right - left);
    for (const index of sorted) {
      removeReferenceAt(index);
    }
    setStatus("已移除参考图", `剩余 ${state.references.length} 张`);
    return { message: `已移除 ${sorted.length} 张参考图，当前剩余 ${state.references.length} 张` };
  }
  if (action === "move") {
    const from = args.from;
    const to = args.to;
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      throw new Error("调整参考图顺序需要提供 from 与 to 序号");
    }
    if (from < 0 || to < 0 || from >= state.references.length || to >= state.references.length) {
      throw new Error(`参考图序号超出范围（当前共 ${state.references.length} 张）`);
    }
    if (from === to) {
      return { message: "参考图顺序未变化" };
    }
    moveReferenceTo(from, to);
    setStatus("已调整参考图顺序", `第 ${from + 1} 张移到第 ${to + 1} 位`);
    return { message: `已将第 ${from + 1} 张参考图移到第 ${to + 1} 位` };
  }
  if (action === "clear") {
    const count = state.references.length;
    if (count === 0) {
      return { message: "当前没有参考图" };
    }
    clearReferences();
    setStatus("已清空参考图", "");
    return { message: `已清空 ${count} 张参考图` };
  }
  throw new Error(`不支持的参考图操作：${action}`);
}
