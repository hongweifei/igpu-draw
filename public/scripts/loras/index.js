// LoRA 面板：列出当前通道可用的 LoRA，管理已选条目、强度与触发词。
//
// 选择结果与强度保存在本地；通道或模型变化后，新清单里不存在的条目会被剔除。
// 每个通道有独立数量上限，达到上限后未选项不可再添加。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { isAdmin } from "../core/session.js";
import { submitDownloadRequest } from "../core/requests.js";
import {
  LORA_WEIGHT_MAX,
  LORA_WEIGHT_MIN,
  LORA_WEIGHT_STEP,
  clampLoraWeight,
  loraWeightKey,
} from "../core/lora-weight.js";
import { currentPreset, state } from "../core/store.js";
import { writeSettings } from "../core/settings.js";
import { create, makeButton } from "../core/ui.js";

const requestedLoras = new Set();

function requestKey(item) {
  return `${state.loraChannel}:${currentPreset()?.modelId ?? ""}:${item.file ?? item.id}`;
}

const STATUS_LABELS = {
  ok: { text: "可用", kind: "ready" },
  ready: { text: "可用", kind: "ready" },
  available: { text: "可用", kind: "ready" },
  download: { text: "点击下载", kind: "download" },
  downloading: { text: "下载中", kind: "download" },
  error: { text: "不可用", kind: "broken" },
  failed: { text: "不可用", kind: "broken" },
  missing: { text: "点击下载", kind: "download" },
};

function statusView(status) {
  return STATUS_LABELS[status] ?? { text: status ?? "未知", kind: "" };
}

function usable(item) {
  return item.status === undefined
    || item.status === ""
    || ["ok", "ready", "available"].includes(item.status);
}

function isSelected(id) {
  return state.loras.some((item) => item.id === id);
}

function loraLimit() {
  const preset = currentPreset();
  if (preset !== null) {
    return preset.loraLimit;
  }
  const channel = state.catalog.channels.find((item) => item.id === state.loraChannel);
  return channel?.loras ?? 8;
}

function selectedWeight(channel, item) {
  if (channel === "npu") {
    return 1;
  }
  return clampLoraWeight(state.loraWeights[loraWeightKey(channel, item.id)] ?? item.weight ?? 1);
}

// 记住当前通道每个 LoRA 的强度；取消选择后再次加入仍使用上次配置。
export function rememberLoraWeights(channel, loras) {
  if (typeof channel !== "string" || channel === "" || channel === "npu") {
    return;
  }
  for (const item of loras) {
    item.weight = clampLoraWeight(item.weight);
    state.loraWeights[loraWeightKey(channel, item.id)] = item.weight;
  }
}

function snapshotLoras() {
  return state.loras.map((item) => `${item.id}:${item.weight}:${item.file}:${item.trigger}`).join("|");
}

function updateBadge() {
  el.loraTabCount.textContent = String(state.loras.length);
  el.loraTabCount.hidden = state.loras.length === 0;
}

function appendTrigger(trigger) {
  const text = trigger.trim();
  if (text === "") {
    return;
  }
  const current = el.prompt.value.trim();
  if (current.toLowerCase().includes(text.toLowerCase())) {
    setStatus("触发词已在提示词中", text);
    return;
  }
  el.prompt.value = current === "" ? text : `${current}, ${text}`;
  writeSettings();
  setStatus("触发词已加入提示词", text);
}

// 请求序号：通道连续切换时，只有最后一次请求的结果可以写进面板。
let requestId = 0;

function describeRemoved(labels) {
  return labels.length <= 2
    ? labels.join("、")
    : `${labels.slice(0, 2).join("、")} 等 ${labels.length} 个`;
}

// 同一文件在不同本地通道里的标识不同：TheNoise 去掉扩展名，
// stable-diffusion.cpp 与 ComfyUI 使用完整相对路径。
function loraFileKey(value) {
  return typeof value === "string"
    ? value.replace(/\\/g, "/").replace(/\.safetensors$/i, "").toLowerCase()
    : "";
}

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

function needsDownload(item) {
  return item.status === "download" || item.status === "missing";
}

async function downloadLora(item, button, status) {
  const model = currentPreset()?.modelId;
  if (state.loraChannel !== "npu" || typeof model !== "string" || model === "") {
    setStatus("无法下载 LoRA", "当前模型没有 VigenFlow 标识");
    return;
  }
  if (!isAdmin()) {
    button.disabled = true;
    status.textContent = "提交中…";
    try {
      await submitDownloadRequest({
        kind: "lora",
        action: "lora-vigenflow",
        payload: { model, file: item.file },
      });
      requestedLoras.add(requestKey(item));
      setStatus("下载申请已提交", item.label);
      renderList();
    } catch (error) {
      button.disabled = false;
      status.textContent = "申请下载";
      setStatus("下载申请未提交", error.message);
    }
    return;
  }
  button.disabled = true;
  status.textContent = "加入中…";
  try {
    await postJson("/api/loras/vigenflow/download", { model, file: item.file });
    status.textContent = "已加入下载";
    setStatus("已加入下载管理器", item.label);
  } catch (error) {
    button.disabled = false;
    status.textContent = statusView(item.status).text;
    setStatus("下载加入失败", error.message);
  }
}

function toggleLora(item) {
  if (isSelected(item.id)) {
    state.loras = state.loras.filter((entry) => entry.id !== item.id);
  } else {
    const limit = loraLimit();
    if (state.loras.length >= limit) {
      setStatus("LoRA 数量已达上限", `当前通道最多 ${limit} 个`);
      return;
    }
    state.loras = [...state.loras, {
      id: item.id,
      label: item.label,
      weight: selectedWeight(state.loraChannel, item),
      file: typeof item.file === "string" && item.file !== "" ? item.file : item.id,
      trigger: typeof item.trigger === "string" ? item.trigger : "",
    }];
  }
  renderLoras();
  writeSettings();
}

function renderSelected() {
  el.loraSelected.innerHTML = "";
  el.loraSelectedSection.hidden = state.loras.length === 0;
  updateBadge();
  const limit = loraLimit();
  el.loraSelectedCounter.textContent = `${state.loras.length} / ${limit}`;

  for (const item of state.loras) {
    const row = create("div", "lora-selected-item");
    const text = create("span", "lora-selected-text");
    text.append(create("span", "lora-selected-name", item.label));

    if (typeof item.trigger === "string" && item.trigger !== "") {
      const trigger = create("button", "lora-trigger-add", `+ ${item.trigger}`);
      trigger.type = "button";
      trigger.title = "把触发词加入提示词";
      trigger.addEventListener("click", () => appendTrigger(item.trigger));
      text.append(trigger);
    }
    row.append(text);

    if (state.loraChannel === "npu") {
      row.title = "VigenFlow 的 LoRA 强度由服务端清单决定，工作台不发送强度";
      row.append(create("span", "lora-fixed-weight", "强度按清单"));
    } else {
      const weight = create("span", "lora-selected-weight");
      const range = create("input");
      range.type = "range";
      range.min = String(LORA_WEIGHT_MIN);
      range.max = String(LORA_WEIGHT_MAX);
      range.step = String(LORA_WEIGHT_STEP);
      range.value = String(item.weight);
      range.title = "LoRA 强度：负值削弱，正值增强";
      range.setAttribute("aria-label", `${item.label} 的强度`);

      const number = create("input", "lora-weight-number");
      number.type = "number";
      number.min = String(LORA_WEIGHT_MIN);
      number.max = String(LORA_WEIGHT_MAX);
      number.step = String(LORA_WEIGHT_STEP);
      number.value = Number(item.weight).toFixed(2);
      number.title = "输入精确强度";
      number.setAttribute("aria-label", `${item.label} 的精确强度`);

      const apply = (value, commit = false) => {
        item.weight = clampLoraWeight(value);
        range.value = String(item.weight);
        state.loraWeights[loraWeightKey(state.loraChannel, item.id)] = item.weight;
        if (commit) {
          number.value = item.weight.toFixed(2);
          writeSettings();
        }
      };

      range.addEventListener("input", () => {
        apply(range.value);
        number.value = item.weight.toFixed(2);
      });
      range.addEventListener("change", () => apply(range.value, true));

      number.addEventListener("input", () => {
        const raw = Number(number.value);
        if (number.value.trim() === "" || !Number.isFinite(raw)) {
          return;
        }
        apply(raw);
      });
      number.addEventListener("change", () => {
        const raw = Number(number.value);
        if (number.value.trim() === "" || !Number.isFinite(raw)) {
          number.value = item.weight.toFixed(2);
          return;
        }
        apply(raw, true);
      });

      weight.append(create("span", "lora-weight-label", "强度"), range, number);
      row.append(weight);
    }

    const remove = makeButton("×", "lora-remove", () => toggleLora({ id: item.id }));
    remove.title = "移除这个 LoRA";
    row.append(remove);
    el.loraSelected.append(row);
  }
}

function renderList() {
  const keyword = el.loraSearch.value.trim().toLowerCase();
  const limit = loraLimit();
  el.loraList.innerHTML = "";
  const matched = state.loraCatalog.items.filter((item) => {
    if (keyword === "") {
      return true;
    }
    return (
      item.label.toLowerCase().includes(keyword) ||
      (item.trigger ?? "").toLowerCase().includes(keyword) ||
      (item.file ?? "").toLowerCase().includes(keyword)
    );
  });

  el.loraMore.hidden = state.loraCatalog.nextOffset === null;
  el.loraMore.textContent = `加载更多 · ${state.loraCatalog.items.length} / ${state.loraCatalog.total}`;
  if (matched.length === 0) {
    const empty = create(
      "p",
      "hint",
      state.loraCatalog.items.length === 0 ? "当前通道没有可用的 LoRA。" : "没有匹配的 LoRA。",
    );
    el.loraList.append(empty);
    return;
  }

  for (const item of matched) {
    const selected = isSelected(item.id);
    const missing = needsDownload(item);
    const requested = requestedLoras.has(requestKey(item));
    const requestable = !isAdmin() && state.loraChannel === "npu" && missing && !requested;
    const downloadable = isAdmin() && state.loraChannel === "npu" && missing;
    const atLimit = !selected && state.loras.length >= limit;
    const blocked = !isAdmin() && missing && !requestable;
    const button = create("button", "lora-item");
    button.type = "button";
    button.classList.toggle("selected", selected);
    button.classList.toggle(
      "unavailable",
      !downloadable
        && !requestable
        && item.status !== undefined
        && item.status !== ""
        && !["ok", "ready", "available"].includes(item.status),
    );
    button.dataset.file = item.file ?? item.id;
    button.disabled = requested || blocked ? true : (downloadable || requestable ? false : atLimit);
    button.title = downloadable
      ? "加入下载管理器"
      : requestable
        ? "提交下载申请"
        : requested
          ? "等待管理员审批"
          : blocked
            ? "需管理员下载"
            : atLimit
              ? `最多选择 ${limit} 个 LoRA`
              : (item.file ?? item.label);

    const check = create("span", "lora-check", "✓");
    const text = create("span", "lora-text");
    text.append(create("span", "lora-name", item.label));
    if (item.baseModel !== "" && item.baseModel !== undefined) {
      text.append(create("span", "lora-trigger", `基础模型 ${item.baseModel}`));
    }
    if (item.trigger !== "" && item.trigger !== undefined) {
      text.append(create("span", "lora-trigger", `触发词 ${item.trigger}`));
    }
    const view = statusView(item.status);
    const statusText = requested
      ? "已提交申请"
      : requestable
        ? "申请下载"
        : (!isAdmin() && missing)
          ? "需管理员下载"
          : view.text;
    const status = create("span", `lora-state ${view.kind}`, statusText);

    button.append(check, text, status);
    button.addEventListener("click", () => {
      if (downloadable || requestable) {
        void downloadLora(item, button, status);
      } else {
        toggleLora(item);
      }
    });
    el.loraList.append(button);
  }
}

export function renderLoras() {
  renderSelected();
  renderList();
}

export function fileKey(value) {
  return String(value ?? "").replace(/\\/g, "/").split("/").pop();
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
