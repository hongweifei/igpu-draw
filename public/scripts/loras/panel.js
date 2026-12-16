// LoRA 面板渲染：已选条目、强度控件、触发词与清单按钮。
import { postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { syncMobileDock } from "../core/layout.js";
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
import {
  isSelected,
  loraLimit,
  needsDownload,
  requestKey,
  requestedLoras,
  selectedWeight,
  statusView,
} from "./shared.js";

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
  syncMobileDock();
  writeSettings();
  setStatus("触发词已加入提示词", text);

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
