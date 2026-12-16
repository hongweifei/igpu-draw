// 助手 LoRA 操作：在已加载列表与当前通道中解析目标并更新选择、强度。

import { getJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { clampLoraWeight, loraWeightKey } from "../../core/lora-weight.js";
import { writeSettings } from "../../core/settings.js";
import { currentPreset, state } from "../../core/store.js";
import { syncUi } from "../../generation/catalog/sync.js";
import { renderLoras } from "../../loras/panel.js";
import { usable } from "../../loras/shared.js";

function normalize(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function candidates() {
  const list = [];
  const seen = new Set();
  const push = (item) => {
    if (item === null || typeof item !== "object" || typeof item.id !== "string" || item.id === "") {
      return;
    }
    if (seen.has(item.id)) {
      return;
    }
    seen.add(item.id);
    list.push(item);
  };
  for (const item of state.loras) {
    push(item);
  }
  for (const item of state.loraCatalog?.items ?? []) {
    push(item);
  }
  return list;
}

function matchTarget(list, target) {
  const key = normalize(target);
  if (key === "") {
    return { matches: [] };
  }
  const idExact = list.filter((item) => normalize(item.id) === key);
  if (idExact.length > 0) {
    return { matches: idExact };
  }
  const exact = list.filter((item) => [item.label, item.trigger, item.file]
    .some((value) => normalize(value) === key));
  if (exact.length > 0) {
    return { matches: exact };
  }
  const partial = list.filter((item) => [item.label, item.trigger, item.file, item.id]
    .some((value) => normalize(value).includes(key)));
  return { matches: partial };
}

async function fetchLoraCandidates(target) {
  if (state.presetId === "") {
    return [];
  }
  const query = new URLSearchParams({
    preset: state.presetId,
    limit: "100",
    offset: "0",
    q: target,
  });
  const payload = await getJson(`/api/loras?${query.toString()}`);
  return Array.isArray(payload.items) ? payload.items : [];
}

async function resolveLora(target, { includeFetched = true } = {}) {
  const text = typeof target === "string" ? target.trim() : "";
  if (text === "") {
    throw new Error("缺少要操作的 LoRA 名称或 id");
  }
  let result = matchTarget(candidates(), text);
  let matches = result.matches;
  if (matches.length === 0 && includeFetched) {
    const fetched = await fetchLoraCandidates(text);
    matches = matchTarget(fetched, text).matches;
  }
  if (matches.length === 0) {
    throw new Error(`当前已加载的 LoRA 列表中没有匹配“${text}”的项目，请先在 LoRA 面板加载或使用完整名称`);
  }
  if (matches.length > 1) {
    const names = matches.slice(0, 4).map((item) => `${item.label || item.id}`).join("、");
    throw new Error(`“${text}”匹配到多个 LoRA：${names}，请使用完整 id 或更准确的名称`);
  }
  return matches[0];
}

function findSelected(target) {
  const key = normalize(target);
  if (key === "") {
    return null;
  }
  const list = state.loras;
  return list.find((item) => normalize(item.id) === key)
    ?? list.find((item) => [item.label, item.trigger, item.file].some((value) => normalize(value) === key))
    ?? (list.filter((item) => [item.label, item.trigger, item.file, item.id].some((value) => normalize(value).includes(key))).length === 1
      ? list.find((item) => [item.label, item.trigger, item.file, item.id].some((value) => normalize(value).includes(key)))
      : null);
}

function persistAndRender() {
  renderLoras();
  syncUi();
  writeSettings();
}

function validWeight(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("LoRA 强度需要是 -2 到 2 之间的数字");
  }
  if (value < -2 || value > 2) {
    throw new Error("LoRA 强度需要在 -2 到 2 之间");
  }
  return clampLoraWeight(value);
}

function ensureWeightSupported() {
  if (state.loraChannel === "npu") {
    throw new Error("当前通道为 VigenFlow，LoRA 强度由服务端清单决定，不能在工作台调整");
  }
}

export async function applyLoraAction(args) {
  const action = args.action;
  if (action === "clear") {
    const removed = state.loras.length;
    if (removed === 0) {
      return { message: "当前没有已启用的 LoRA" };
    }
    state.loras = [];
    persistAndRender();
    setStatus("已清空 LoRA", `移除 ${removed} 个 LoRA`);
    return { message: `已清空 ${removed} 个 LoRA` };
  }
  if (!["add", "remove", "set_weight"].includes(action)) {
    throw new Error(`不支持的 LoRA 操作：${action}`);
  }
  const preset = currentPreset();
  if (preset === null) {
    throw new Error("请先选择图像模型");
  }
  const target = typeof args.lora === "string" ? args.lora.trim() : "";
  if (target === "") {
    throw new Error("请提供要操作的 LoRA 名称或 id");
  }
  if (action === "set_weight") {
    ensureWeightSupported();
    if (args.weight === undefined) {
      throw new Error("设置 LoRA 强度时缺少 weight");
    }
    const weight = validWeight(args.weight);
    const selected = findSelected(target);
    if (selected === null) {
      throw new Error(`LoRA“${target}”当前未启用，请先启用再调整强度`);
    }
    selected.weight = weight;
    state.loraWeights[loraWeightKey(state.loraChannel, selected.id)] = weight;
    persistAndRender();
    setStatus("已调整 LoRA 强度", `${selected.label} · ${weight.toFixed(2)}`);
    return { message: `已把 LoRA“${selected.label}”的强度设为 ${weight.toFixed(2)}` };
  }
  if (action === "remove") {
    const selected = findSelected(target);
    if (selected !== null) {
      state.loras = state.loras.filter((item) => item !== selected);
      persistAndRender();
      setStatus("已停用 LoRA", selected.label);
      return { message: `已停用 LoRA“${selected.label}”` };
    }
    const item = await resolveLora(target);
    return { message: `LoRA“${item.label || item.id}”当前未启用，无需停用` };
  }
  // add
  if (state.loraChecking) {
    throw new Error("正在确认当前模型支持的 LoRA，请稍后再试");
  }
  const limit = preset.loraLimit ?? 0;
  if (limit <= 0) {
    throw new Error(`当前模型 ${preset.label} 不支持 LoRA`);
  }
  const item = await resolveLora(target);
  if (!usable(item)) {
    throw new Error(`LoRA“${item.label || item.id}”尚未下载或当前不可用，请先在 LoRA 面板处理`);
  }
  const selected = state.loras.find((entry) => entry.id === item.id);
  if (selected !== undefined) {
    if (args.weight !== undefined) {
      ensureWeightSupported();
      const weight = validWeight(args.weight);
      selected.weight = weight;
      state.loraWeights[loraWeightKey(state.loraChannel, selected.id)] = weight;
      persistAndRender();
      setStatus("已更新 LoRA 强度", `${selected.label} · ${weight.toFixed(2)}`);
      return { message: `LoRA“${selected.label}”已启用，强度设为 ${weight.toFixed(2)}` };
    }
    return { message: `LoRA“${selected.label}”已经启用` };
  }
  if (state.loras.length >= limit) {
    throw new Error(`当前模型最多启用 ${limit} 个 LoRA，请先停用其他 LoRA`);
  }
  let weight = 1;
  if (args.weight !== undefined) {
    ensureWeightSupported();
    weight = validWeight(args.weight);
  } else if (state.loraChannel !== "npu") {
    const saved = state.loraWeights[loraWeightKey(state.loraChannel, item.id)];
    weight = clampLoraWeight(typeof item.weight === "number" ? item.weight : saved ?? 1);
  }
  const entry = {
    id: item.id,
    label: typeof item.label === "string" && item.label !== "" ? item.label : item.id,
    weight,
    file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
    trigger: typeof item.trigger === "string" ? item.trigger : "",
  };
  state.loras = [...state.loras, entry];
  if (state.loraChannel !== "npu") {
    state.loraWeights[loraWeightKey(state.loraChannel, entry.id)] = weight;
  }
  persistAndRender();
  setStatus("已启用 LoRA", entry.label);
  return {
    message: state.loraChannel === "npu"
      ? `已启用 LoRA“${entry.label}”（强度由清单决定）`
      : `已启用 LoRA“${entry.label}”，强度 ${weight.toFixed(2)}`,
    trigger: entry.trigger,
  };
}
