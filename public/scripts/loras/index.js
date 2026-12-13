// LoRA 面板：列出当前通道可用的 LoRA，管理已选条目、权重与触发词。
//
// 选择结果与权重保存在本地；通道或模型变化后，新清单里不存在的条目会被剔除。
// 每个通道有独立数量上限，达到上限后未选项不可再添加。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { currentPreset, state } from "../core/store.js";
import { writeSettings } from "../core/settings.js";
import { create, makeButton } from "../core/ui.js";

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

// 读取当前通道的 LoRA 清单；分页追加时保留已选条目。
export async function loadLoras(channel, model, { offset = 0, append = false, refresh = false } = {}) {
  const ticket = ++requestId;
  state.loraChannel = channel;
  if (channel === null) {
    state.loraCatalog = { items: [], total: 0, nextOffset: null };
    renderLoras();
    return [];
  }
  const label = state.catalog.channels.find((item) => item.id === channel)?.label ?? channel;
  el.loraSource.textContent = channel === "npu" ? `正在启动 ${label} 以读取清单…` : `正在读取 ${label} 的清单…`;
  renderLoras();
  try {
    const query = new URLSearchParams({
      channel,
      model,
      offset: String(offset),
      limit: "100",
      q: el.loraSearch.value.trim(),
    });
    if (refresh) {
      query.set("refresh", "1");
    }
    const payload = await getJson(`/api/loras?${query.toString()}`);
    if (ticket !== requestId) {
      return [];
    }
    const items = payload.items ?? [];
    const before = snapshotLoras();
    const byId = new Map(items.map((item) => [item.id, item]));
    state.loras = state.loras.map((entry) => {
      const item = byId.get(entry.id);
      if (item === undefined) {
        return entry;
      }
      if (!usable(item)) {
        return null;
      }
      return {
        ...entry,
        label: item.label,
        weight: channel === "npu" ? 1 : entry.weight,
        file: typeof item.file === "string" && item.file !== "" ? item.file : entry.file ?? entry.id,
        trigger: typeof item.trigger === "string" ? item.trigger : entry.trigger,
      };
    }).filter((entry) => entry !== null).slice(0, loraLimit());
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
    return items;
  } catch (error) {
    if (ticket !== requestId) {
      return [];
    }
    state.loraCatalog = { items: [], total: 0, nextOffset: null };
    el.loraSource.textContent = `${label} 的清单读取失败：${error.message}`;
    renderLoras();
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
      weight: state.loraChannel === "npu" ? 1 : (item.weight ?? 1),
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
      row.classList.add("no-weight");
      row.title = "VigenFlow 的 LoRA 权重由服务端固定";
    } else {
      const weight = create("span", "lora-selected-weight");
      const range = create("input");
      range.type = "range";
      range.min = "0.1";
      range.max = "2";
      range.step = "0.05";
      range.value = String(item.weight);
      const output = create("output", "", Number(item.weight).toFixed(2));
      range.addEventListener("input", () => {
        item.weight = Number(range.value);
        output.textContent = item.weight.toFixed(2);
      });
      range.addEventListener("change", writeSettings);
      weight.append(range, output);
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
    const downloadable = state.loraChannel === "npu" && needsDownload(item);
    const atLimit = !selected && state.loras.length >= limit;
    const button = create("button", "lora-item");
    button.type = "button";
    button.classList.toggle("selected", selected);
    button.classList.toggle(
      "unavailable",
      !downloadable
        && item.status !== undefined
        && item.status !== ""
        && !["ok", "ready", "available"].includes(item.status),
    );
    button.dataset.file = item.file ?? item.id;
    button.disabled = downloadable ? false : atLimit;
    button.title = downloadable
      ? "加入下载管理器"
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
    const status = create("span", `lora-state ${view.kind}`, view.text);

    button.append(check, text, status);
    button.addEventListener("click", () => {
      if (downloadable) {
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

function fileKey(value) {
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
