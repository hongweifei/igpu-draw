
// 当前通道 LoRA 清单的读取、保留与定位。
import { getJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { loraWeightKey } from "../core/lora-weight.js";
import { currentPreset, state } from "../core/store.js";
import { writeSettings } from "../core/settings.js";
import {
  describeRemoved,
  fileKey,
  loraFileKey,
  loraLimit,
  selectedWeight,
  usable,
} from "./shared.js";

import { renderLoras } from "./panel.js";

function snapshotLoras() {
  return state.loras.map((item) => `${item.id}:${item.weight}:${item.file}:${item.trigger}`).join("|");
}
// 请求序号：通道连续切换时，只有最后一次请求的结果可以写进面板。
let requestId = 0;
// 只有最新一次清单请求结束时才解除“正在确认 LoRA 支持”的状态。
function settleLoras(ticket) {
  if (ticket === requestId) {
    document.dispatchEvent(new CustomEvent("loras-settled"));
  }
}

// 读取当前通道的 LoRA 清单；服务端同时返回已选条目在当前模型上的状态。
// 切换通道或模型后，清单里不存在的已选条目会被移除，避免把旧模型
// 的 LoRA 带进新模型；搜索与分页读取时已选条目仍会保留。
export async function loadLoras(channel, model, { offset = 0, append = false, refresh = false, scopeChanged = false } = {}) {
  const ticket = ++requestId;
  const presetId = currentPreset()?.id ?? "";
  const switched = scopeChanged || channel !== state.loraChannel || model !== state.loraModel || presetId !== state.loraPreset;
  state.loraChannel = channel;
  state.loraModel = model;
  state.loraPreset = presetId;
  if (channel === null) {
    const removed = state.loras.map((entry) => entry.label);
    state.loras = [];
    state.loraCatalog = { items: [], total: 0, nextOffset: null };
    if (removed.length > 0) {
      writeSettings();
      setStatus("已清除 LoRA", `当前没有模型，移除 ${describeRemoved(removed)}`);
    }
    renderLoras();
    settleLoras(ticket);
    return [];
  }
  const label = state.catalog.channels.find((item) => item.id === channel)?.label ?? channel;
  el.loraSource.textContent = channel === "npu" ? `正在启动 ${label} 以读取清单…` : `正在读取 ${label} 的清单…`;
  renderLoras();
  try {
    const query = new URLSearchParams({
      channel,
      model,
      preset: presetId,
      offset: String(offset),
      limit: "100",
      q: el.loraSearch.value.trim(),
    });
    for (const entry of state.loras) {
      query.append("selected", entry.id);
    }
    if (refresh) {
      query.set("refresh", "1");
    }
    const payload = await getJson(`/api/loras?${query.toString()}`);
    if (ticket !== requestId) {
      return [];
    }
    const items = payload.items ?? [];
    const before = snapshotLoras();
    const supported = new Map((payload.selected ?? []).map((item) => [item.id, item]));
    const supportedByFile = new Map((payload.selected ?? []).map((item) => [loraFileKey(item.file), item]));
    const removed = [];
    const kept = [];
    for (const entry of state.loras) {
      const fileKey = loraFileKey(entry.file ?? entry.id);
      const item = supported.get(entry.id) ?? (fileKey === "" ? undefined : supportedByFile.get(fileKey));
      if (item === undefined || !usable(item)) {
        removed.push(entry.label);
        continue;
      }
      const weight = selectedWeight(channel, entry);
      state.loraWeights[loraWeightKey(channel, item.id)] = weight;
      kept.push({
        ...entry,
        id: item.id,
        label: item.label,
        weight,
        file: typeof item.file === "string" && item.file !== "" ? item.file : entry.file ?? entry.id,
        trigger: typeof item.trigger === "string" ? item.trigger : entry.trigger,
      });
    }
    const limit = loraLimit();
    for (const entry of kept.slice(limit)) {
      removed.push(entry.label);
    }
    state.loras = kept.slice(0, limit);
    if (removed.length > 0) {
      setStatus("LoRA 已按当前模型调整", `移除 ${describeRemoved(removed)}`);
    }
    const previous = append ? state.loraCatalog.items : [];
    state.loraCatalog = {
      items: append ? [...previous, ...items] : items,
      total: payload.total ?? items.length,
      nextOffset: payload.nextOffset ?? null,
    };
    if (snapshotLoras() !== before) {
      writeSettings();
    }
    el.loraSource.textContent = model === "" ? label : `${label} · ${model}`;
    renderLoras();
    settleLoras(ticket);
    return items;
  } catch (error) {
    if (ticket !== requestId) {
      return [];
    }
    if (switched && state.loras.length > 0) {
      const removed = state.loras.map((entry) => entry.label);
      state.loras = [];
      writeSettings();
      setStatus("无法确认 LoRA 支持", `新模型清单读取失败，移除 ${describeRemoved(removed)}`);
    }
    state.loraCatalog = { items: [], total: 0, nextOffset: null };
    el.loraSource.textContent = `${label} 的清单读取失败：${error.message}`;
    renderLoras();
    settleLoras(ticket);
    return [];
  }
}

export function clearLoras() {
  if (state.loras.length === 0) {
    return;
  }
  state.loras = [];
  renderLoras();
  writeSettings();
}
// 清除过滤并滚动到指定文件；VigenFlow 只返回文件名，因此按基名匹配。
export async function locateLora(file) {
  const wanted = fileKey(file);
  if (wanted === "") {
    return false;
  }
  el.loraSearch.value = wanted.replace(/\.safetensors$/i, "");
  await loadLoras(state.loraChannel, state.loraModel, { refresh: true });
  const target = [...el.loraList.querySelectorAll(".lora-item")].find(
    (button) => fileKey(button.dataset.file) === wanted,
  );
  if (target === undefined) {
    return false;
  }
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  target.classList.add("located");
  setTimeout(() => target.classList.remove("located"), 1800);
  return true;
}

// 下载任务进入终态后重新读取当前通道，避免「已加入下载」一直留在按钮上。
document.addEventListener("loras-changed", () => {
  if (state.loraChannel !== "") {
    void loadLoras(state.loraChannel, state.loraModel, { refresh: true });
  }
});
