// 在线模型：多个供应商与模型，声明文本、图片、视频输入输出能力。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { badge, statusText } from "./shared.js";
import { modelState } from "./state.js";

const MODALITIES = ["text", "image", "video"];
const LABELS = { text: "文本", image: "图片", video: "视频" };

let draft = null;
let requestSeq = 0;
let saving = false;
let dirty = false;

function cloneDraft(view) {
  return {
    providers: view.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      protocol: provider.protocol ?? "openai",
    })),
    models: view.models.map((model) => ({
      id: model.id,
      providerId: model.providerId,
      name: model.name,
      label: model.label,
      input: [...model.input],
      output: [...model.output],
      referenceLimit: model.referenceLimit ?? 1,
      reasoning: model.reasoning ?? "default",
      reasoningStyle: model.reasoningStyle ?? "openai",
      contextWindow: model.contextWindow ?? 32768,
    })),
  };
}

function providerModels(providerId) {
  return draft.models.filter((model) => model.providerId === providerId);
}

function markDirty() {
  dirty = true;
  statusText("有未保存的修改");
}

function field(label, value, onInput, options = {}) {
  const box = create("label", "field");
  box.append(create("span", "field-label", label));
  const input = create("input");
  input.type = options.type ?? "text";
  input.value = value;
  input.autocomplete = "off";
  if (options.min !== undefined) {
    input.min = String(options.min);
  }
  if (options.max !== undefined) {
    input.max = String(options.max);
  }
  if (options.step !== undefined) {
    input.step = String(options.step);
  }
  if (options.placeholder !== undefined) {
    input.placeholder = options.placeholder;
  }
  input.addEventListener("input", () => {
    onInput(input.value);
    markDirty();
  });
  box.append(input);
  return box;
}

function selectField(label, value, options, onChange) {
  const box = create("label", "field");
  box.append(create("span", "field-label", label));
  const select = create("select");
  for (const [id, text] of options) {
    const option = create("option", "", text);
    option.value = id;
    select.append(option);
  }
  select.value = value;
  select.addEventListener("change", () => {
    onChange(select.value);
    markDirty();
  });
  box.append(select);
  return box;
}

function modalityPicker(model, key) {
  const row = create("div", "online-modalities");
  for (const modality of MODALITIES) {
    const option = create("label", "online-modality");
    const input = create("input");
    input.type = "checkbox";
    input.checked = model[key].includes(modality);
    input.addEventListener("change", () => {
      const selected = new Set(model[key]);
      if (input.checked) {
        selected.add(modality);
      } else {
        selected.delete(modality);
      }
      model[key] = MODALITIES.filter((item) => selected.has(item));
      markDirty();
    });
    option.append(input, document.createTextNode(LABELS[modality]));
    row.append(option);
  }
  return row;
}

function providerCard(provider) {
  const models = providerModels(provider.id);
  const card = create("section", "online-provider");
  const head = create("div", "online-provider-head");
  head.append(badge("供应商", "channel"));
  const providerTitle = create("strong", "", provider.name === "" ? "未命名供应商" : provider.name);
  head.append(providerTitle);
  head.append(badge(`${models.length} 个模型`, "used"));
  const remove = makeButton("删除供应商", "ghost tiny danger-text", () => {
    if (!window.confirm(`删除供应商「${provider.name || "未命名"}」及其全部模型？`)) {
      return;
    }
    draft.models = draft.models.filter((model) => model.providerId !== provider.id);
    draft.providers = draft.providers.filter((item) => item.id !== provider.id);
    markDirty();
    render();
  });
  head.append(remove);
  card.append(head);

  const fields = create("div", "online-fields");
  fields.append(
    field("名称", provider.name, (value) => {
      provider.name = value;
      providerTitle.textContent = value === "" ? "未命名供应商" : value;
    }, { placeholder: "例如 OpenAI" }),
    selectField("接口协议", provider.protocol ?? "openai", [
      ["openai", "OpenAI 兼容"],
      ["anthropic", "Anthropic Messages"],
      ["gemini", "Google Gemini"],
    ], (value) => { provider.protocol = value; }),
    field("接口地址", provider.baseUrl, (value) => { provider.baseUrl = value; }, { placeholder: "https://api.openai.com/v1" }),
    field("API Key", provider.apiKey, (value) => { provider.apiKey = value; }, { type: "password", placeholder: "可留空" }),
  );
  card.append(fields);

  const modelHead = create("div", "resource-heading");
  modelHead.append(create("h3", "", "模型"));
  modelHead.append(create("span", "hint", "每个模型声明自己的输入与输出能力"));
  const addModel = makeButton("新增模型", "ghost tiny", () => {
    draft.models.push({
      id: crypto.randomUUID(),
      providerId: provider.id,
      name: "",
      label: "",
      input: ["text"],
      output: ["text"],
      referenceLimit: 1,
      reasoning: "default",
      reasoningStyle: "openai",
      contextWindow: 32768,
    });
    markDirty();
    render();
  });
  modelHead.append(addModel);
  card.append(modelHead);

  if (models.length === 0) {
    card.append(create("p", "hint", "这个供应商还没有模型。"));
    return card;
  }

  const list = create("div", "online-models");
  for (const model of models) {
    const item = create("article", "online-model");
    const itemHead = create("div", "online-model-head");
    const modelTitle = create("strong", "", model.label === "" ? "未命名模型" : model.label);
    itemHead.append(modelTitle);
    itemHead.append(makeButton("删除模型", "ghost tiny danger-text", () => {
      draft.models = draft.models.filter((entry) => entry.id !== model.id);
      markDirty();
      render();
    }));
    item.append(itemHead);

    const modelFields = create("div", "online-fields");
    modelFields.append(
      field("显示名称", model.label, (value) => {
        model.label = value;
        modelTitle.textContent = value === "" ? "未命名模型" : value;
      }, { placeholder: "例如 GPT-4o mini" }),
      field("模型标识", model.name, (value) => { model.name = value; }, { placeholder: "例如 gpt-4o-mini" }),
      field("参考图上限", String(model.referenceLimit ?? 1), (value) => {
        const limit = Number(value);
        model.referenceLimit = Number.isFinite(limit) ? Math.max(0, Math.min(10, Math.round(limit))) : 1;
      }, { type: "number", min: 0, max: 10, step: 1, placeholder: "1" }),
    );
    item.append(modelFields);

    const capabilities = create("div", "online-capabilities");
    const input = create("div", "online-capability");
    input.append(create("span", "field-label", "输入支持"));
    input.append(modalityPicker(model, "input"));
    const output = create("div", "online-capability");
    output.append(create("span", "field-label", "输出支持"));
    output.append(modalityPicker(model, "output"));
    capabilities.append(input, output);
    item.append(capabilities);
    if (model.output.includes("text")) {
      const reasoningRow = create("div", "online-fields online-reasoning");
      reasoningRow.append(
        selectField("思考强度", model.reasoning ?? "default", [
          ["default", "模型默认"],
          ["low", "低"],
          ["medium", "中"],
          ["high", "高"],
        ], (value) => { model.reasoning = value; }),
        selectField("思考参数", model.reasoningStyle ?? "openai", [
          ["openai", "OpenAI · reasoning_effort"],
          ["openrouter", "OpenRouter · reasoning"],
        ], (value) => { model.reasoningStyle = value; }),
        field("上下文窗口", String(model.contextWindow ?? 32768), (value) => {
          model.contextWindow = Number(value) || 32768;
        }, { type: "number", min: 4096, max: 2000000, step: 1024, placeholder: "32768" }),
      );
      item.append(reasoningRow);
    }
    list.append(item);
  }
  card.append(list);
  return card;
}

function summaryRow() {
  const row = create("div", "online-toolbar");
  const copy = create("div");
  const providers = draft?.providers.length ?? 0;
  const models = draft?.models.length ?? 0;
  copy.append(create("strong", "", `${providers} 个供应商 · ${models} 个模型`));
  copy.append(create("p", "hint", "供应商持有接口与密钥；模型声明文本、图片、视频输入输出能力。"));
  row.append(copy);
  row.append(makeButton("新增供应商", "primary small", () => {
    draft.providers.push({
      id: crypto.randomUUID(),
      name: "",
      baseUrl: "",
      apiKey: "",
      protocol: "openai",
    });
    markDirty();
    render();
  }));
  return row;
}

function render() {
  const scroll = el.modelBody.scrollTop;
  el.modelBody.replaceChildren();
  if (draft === null) {
    el.modelBody.append(create("p", "hint", "正在读取在线模型配置…"));
    return;
  }
  el.modelBody.append(summaryRow());
  if (draft.providers.length === 0) {
    const empty = create("div", "resource-summary");
    empty.append(create("strong", "", "尚未配置在线模型"));
    empty.append(create("span", "hint", "新增供应商后，为它的模型选择输入与输出能力。"));
    el.modelBody.append(empty);
  } else {
    for (const provider of draft.providers) {
      el.modelBody.append(providerCard(provider));
    }
  }
  el.modelBody.scrollTop = scroll;
}

export async function loadOnlineModels(force = false) {
  if (draft !== null && !force) {
    render();
    statusText(`${draft.providers.length} 个供应商 · ${draft.models.length} 个模型${dirty ? " · 未保存" : ""}`);
    return;
  }
  if (dirty && force && !window.confirm("重新读取会丢弃未保存的修改，继续？")) {
    return;
  }
  const ticket = ++requestSeq;
  statusText("正在读取在线模型…");
  try {
    const view = await getJson("/api/online-models");
    if (ticket !== requestSeq) {
      return;
    }
    draft = cloneDraft(view);
    dirty = false;
    if (modelState.activeTab === "online") {
      render();
      const summary = view.summary;
      statusText(`${summary.providers} 个供应商 · ${summary.models} 个模型`);
    }
  } catch (error) {
    statusText(`读取在线模型失败：${error.message}`);
    render();
  }
}

export async function saveOnlineModels() {
  if (saving || draft === null) {
    return;
  }
  saving = true;
  el.modelOnlineSave.disabled = true;
  statusText("正在保存在线模型…");
  try {
    const view = await postJson("/api/online-models/save", draft);
    draft = cloneDraft(view);
    dirty = false;
    render();
    document.dispatchEvent(new CustomEvent("online-models-changed", { detail: view }));
    statusText(`已保存 ${view.summary.providers} 个供应商 · ${view.summary.models} 个模型`);
    setStatus("在线模型已保存", `${view.summary.providers} 个供应商 · ${view.summary.models} 个模型`);
    showToast("在线模型已保存", { detail: "配置已保存到本地数据库", kind: "success" });
  } catch (error) {
    statusText(`保存失败：${error.message}`);
    setStatus("在线模型保存失败", error.message);
    showToast("在线模型保存失败", { detail: error.message, kind: "error" });
  } finally {
    saving = false;
    el.modelOnlineSave.disabled = false;
  }
}
