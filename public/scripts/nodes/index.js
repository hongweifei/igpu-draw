// 计算节点设置：管理员维护远程 iGPU Draw 节点，保存后刷新模型目录。
//
// 节点令牌只在创建或更换时提交；编辑时留空表示保留服务端已保存的令牌。

import { getJson, postJson } from "../core/api.js";
import { formatBytes } from "../core/format.js";
import { create, makeButton } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";

const body = document.getElementById("nodesBody");
const status = document.getElementById("nodesStatus");
const refreshButton = document.getElementById("nodesRefresh");

let nodes = [];
let editingId = null;
let busy = false;
let loaded = false;
let loadError = "";

let formTitle;
let formHint;
let form;
let nameInput;
let baseUrlInput;
let tokenInput;
let tokenToggle;
let enabledInput;
let saveButton;
let testButton;
let cancelButton;
let listSection;

function setStatus(text) {
  status.textContent = text;
}

function formatTime(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN");
}

function field(label, control, hint = "") {
  const wrapper = create("label", "field");
  wrapper.append(create("span", "field-label", label), control);
  if (hint !== "") {
    wrapper.append(create("span", "hint", hint));
  }
  return wrapper;
}

function secretField(input) {
  const wrapper = create("span", "secret-field");
  tokenToggle = makeButton("显示", "ghost tiny secret-toggle", () => {
    const visible = input.type === "text";
    input.type = visible ? "password" : "text";
    tokenToggle.textContent = visible ? "显示" : "隐藏";
  });
  wrapper.append(input, tokenToggle);
  tokenInput.addEventListener("blur", () => {
    if (tokenInput.type === "text") {
      tokenInput.type = "password";
      tokenToggle.textContent = "显示";
    }
  });
  return wrapper;
}

function buildForm() {
  const card = create("section", "nodes-form-card");
  const head = create("div", "nodes-form-head");
  const copy = create("div", "nodes-form-copy");
  formTitle = create("strong", "", "添加节点");
  formHint = create("p", "hint", "填写运行 iGPU Draw 的另一台设备地址与网关令牌。");
  copy.append(formTitle, formHint);
  head.append(copy);
  card.append(head);

  form = create("form", "nodes-form");
  form.noValidate = true;

  nameInput = create("input");
  nameInput.type = "text";
  nameInput.name = "name";
  nameInput.placeholder = "例如：实验室 4090";
  nameInput.autocomplete = "off";

  baseUrlInput = create("input");
  baseUrlInput.type = "url";
  baseUrlInput.name = "baseUrl";
  baseUrlInput.placeholder = "http://127.0.0.1:8766";
  baseUrlInput.autocomplete = "off";

  tokenInput = create("input");
  tokenInput.type = "password";
  tokenInput.name = "token";
  tokenInput.placeholder = "节点网关令牌";
  tokenInput.autocomplete = "off";

  enabledInput = create("input");
  enabledInput.type = "checkbox";
  enabledInput.checked = true;
  const switchWrap = create("span", "switch");
  const track = create("span", "switch-track");
  track.append(create("span", "switch-thumb"));
  switchWrap.append(enabledInput, track);
  const enabledField = create("label", "field checkbox-field");
  enabledField.append(create("span", "field-label", "启用"), switchWrap);

  const enabledRow = create("div", "nodes-enabled-row");
  enabledRow.append(enabledField);

  form.append(
    field("名称", nameInput),
    field("服务地址", baseUrlInput),
    field("节点令牌", secretField(tokenInput)),
    enabledRow,
  );

  const actions = create("div", "nodes-form-actions");
  saveButton = create("button", "primary small", "保存节点");
  saveButton.type = "submit";
  testButton = makeButton("测试连接", "ghost small", () => {
    void testConnection();
  });
  cancelButton = makeButton("取消编辑", "ghost small", () => {
    resetForm();
    render();
    setStatus("已取消编辑");
  });
  actions.append(saveButton, testButton, cancelButton);
  form.append(actions);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveNode();
  });

  card.append(form);
  listSection = create("section", "nodes-list-section");
  body.append(card, listSection);
}

function resetForm() {
  editingId = null;
  nameInput.value = "";
  baseUrlInput.value = "";
  tokenInput.value = "";
  tokenInput.type = "password";
  tokenInput.placeholder = "节点网关令牌";
  tokenInput.required = true;
  tokenToggle.textContent = "显示";
  enabledInput.checked = true;
  nameInput.removeAttribute("aria-invalid");
  baseUrlInput.removeAttribute("aria-invalid");
  tokenInput.removeAttribute("aria-invalid");
}

function startEdit(node) {
  if (node.local === true) {
    return;
  }
  editingId = node.id;
  nameInput.value = node.name ?? "";
  baseUrlInput.value = node.baseUrl ?? "";
  tokenInput.value = "";
  tokenInput.type = "password";
  tokenInput.placeholder = "留空保留当前令牌";
  tokenInput.required = false;
  tokenToggle.textContent = "显示";
  enabledInput.checked = node.enabled !== false;
  nameInput.removeAttribute("aria-invalid");
  baseUrlInput.removeAttribute("aria-invalid");
  tokenInput.removeAttribute("aria-invalid");
  renderFormState();
  updateBusy();
  nameInput.focus();
}

function renderFormState() {
  const editing = editingId !== null;
  formTitle.textContent = editing ? "编辑节点" : "添加节点";
  formHint.textContent = editing
    ? "留空节点令牌会保留已保存的令牌；保存或刷新后同步远程模型。"
    : "填写运行 iGPU Draw 的另一台设备地址与网关令牌。";
  tokenInput.placeholder = editing ? "留空保留当前令牌" : "节点网关令牌";
  tokenInput.required = !editing;
  cancelButton.hidden = !editing;
}

function statusBadge(node) {
  if (node.enabled === false) {
    return create("span", "nodes-badge disabled", "已停用");
  }
  if (node.status?.online === true) {
    return create("span", "nodes-badge online", "在线");
  }
  if (node.status?.fetchedAt === null || node.status?.fetchedAt === undefined) {
    if (!node.status?.error) {
      return create("span", "nodes-badge unknown", "尚未检测");
    }
  }
  return create("span", "nodes-badge offline", "离线");
}

function nodeInfoLine(node) {
  const info = node.node;
  if (info === null || info === undefined) {
    return "";
  }
  const parts = [
    info.hostname,
    info.platformLabel ?? info.platform,
    info.version === null || info.version === undefined || info.version === "" ? "" : `v${info.version}`,
  ].filter((value) => typeof value === "string" && value !== "");
  return parts.join(" · ");
}

function hardwareLine(node) {
  const hardware = node.hardware;
  if (hardware === null || hardware === undefined) {
    return "";
  }
  const vendor = hardware.vendorLabel ?? hardware.vendor ?? "";
  const name = hardware.name ?? "";
  const model = [vendor, name].filter((value) => typeof value === "string" && value !== "").join(" ");
  const memory = hardware.memoryBytes === null || hardware.memoryBytes === undefined
    ? ""
    : `${formatBytes(hardware.memoryBytes)} 内存`;
  return [model, memory].filter((value) => value !== "").join(" · ");
}

function buildNodeCard(node) {
  const local = node.local === true;
  const card = create("article", "nodes-card");
  if (local) {
    card.classList.add("local");
  }
  if (node.enabled === false) {
    card.classList.add("disabled");
  }

  const head = create("div", "nodes-card-head");
  const title = create("div", "nodes-card-title");
  title.append(create("strong", "", node.name ?? "未命名节点"));
  const badges = create("div", "nodes-card-badges");
  if (local) {
    badges.append(create("span", "nodes-badge local", "本机"));
  }
  badges.append(statusBadge(node));
  if (node.enabled === false) {
    badges.append(create("span", "nodes-badge muted", "未启用"));
  }
  title.append(badges);
  head.append(title);

  if (!local) {
    const actions = create("div", "nodes-card-actions");
    const edit = makeButton("编辑", "ghost tiny", () => {
      startEdit(node);
    });
    const refresh = makeButton("刷新", "ghost tiny", () => {
      void refreshOne(node);
    });
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      void removeNode(node);
    });
    edit.disabled = busy;
    refresh.disabled = busy;
    remove.disabled = busy;
    actions.append(edit, refresh, remove);
    head.append(actions);
  }
  card.append(head);

  const url = create("div", "nodes-card-url");
  url.append(create("span", "field-label", "服务地址"), create("code", "", node.baseUrl ?? ""));
  card.append(url);

  const details = create("div", "nodes-card-details");
  const info = nodeInfoLine(node);
  if (info !== "") {
    details.append(create("p", "nodes-info", `节点：${info}`));
  }
  const hardware = hardwareLine(node);
  if (hardware !== "") {
    details.append(create("p", "nodes-info", `硬件：${hardware}`));
  }
  const presetCount = Array.isArray(node.presets) ? node.presets.length : 0;
  details.append(create("p", "nodes-info", `可运行模型：${presetCount} 个`));

  const fetchedAt = formatTime(node.status?.fetchedAt);
  if (fetchedAt !== "") {
    details.append(create("p", "nodes-meta", `最近检测：${fetchedAt}`));
  }
  if (node.enabled !== false && node.status?.online !== true && node.status?.error) {
    details.append(create("p", "nodes-error", `最近错误：${node.status.error}`));
  } else if (node.enabled !== false) {
    const lastErrorAt = formatTime(node.status?.lastErrorAt);
    if (node.status?.online !== true && lastErrorAt !== "") {
      details.append(create("p", "nodes-meta", `上次失败：${lastErrorAt}`));
    }
  }
  card.append(details);

  if (Array.isArray(node.presets) && node.presets.length > 0) {
    const presets = create("div", "nodes-presets");
    for (const preset of node.presets) {
      const chip = create("span", "nodes-preset");
      const label = preset.label ?? preset.id ?? "未命名模型";
      chip.textContent = preset.channelLabel ? `${label} · ${preset.channelLabel}` : label;
      chip.title = label;
      presets.append(chip);
    }
    card.append(presets);
  }
  return card;
}

function renderList() {
  if (listSection === null) {
    return;
  }
  listSection.replaceChildren();
  const head = create("div", "nodes-list-head");
  head.append(create("strong", "", "已配置节点"));
  head.append(create("span", "counter", String(nodes.length)));
  listSection.append(head);

  if (!loaded) {
    listSection.append(create("p", "nodes-empty", "正在读取计算节点…"));
    return;
  }
  if (loadError !== "") {
    listSection.append(create("p", "nodes-empty", `读取计算节点失败：${loadError}`));
    return;
  }
  if (nodes.length === 0) {
    listSection.append(create("p", "nodes-empty", "尚未配置计算节点。在线节点上可直接运行的本地模型会出现在模型选择器中。"));
    return;
  }
  const list = create("div", "nodes-list");
  for (const node of nodes) {
    list.append(buildNodeCard(node));
  }
  listSection.append(list);
}

function updateBusy() {
  for (const button of body.querySelectorAll("button")) {
    button.disabled = busy;
  }
  refreshButton.disabled = busy;
}

function render() {
  renderFormState();
  renderList();
  updateBusy();
}

function summaryText() {
  const online = nodes.filter((node) => node.enabled !== false && node.status?.online === true).length;
  if (nodes.length === 0) {
    return "尚未配置计算节点";
  }
  return `${nodes.length} 个节点 · ${online} 在线`;
}

function applyNodes(payload) {
  if (Array.isArray(payload?.nodes)) {
    nodes = payload.nodes;
  }
  if (editingId !== null && !nodes.some((node) => node.id === editingId)) {
    resetForm();
  }
}

async function load() {
  if (busy) {
    return;
  }
  loaded = false;
  loadError = "";
  setStatus("正在读取计算节点…");
  render();
  try {
    const payload = await getJson("/api/nodes");
    nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
    loaded = true;
    render();
    setStatus(summaryText());
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    nodes = [];
    loaded = true;
    loadError = error.message;
    render();
    setStatus(`计算节点读取失败：${error.message}`);
  }
}

async function refreshAll() {
  if (busy) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus("正在刷新全部节点…");
  try {
    const payload = await postJson("/api/nodes/refresh", {});
    loaded = true;
    loadError = "";
    applyNodes(payload);
    render();
    setStatus(summaryText());
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`刷新失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function refreshOne(node) {
  if (busy) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus(`正在刷新节点「${node.name}」…`);
  try {
    const payload = await postJson("/api/nodes/refresh", { id: node.id });
    loaded = true;
    applyNodes(payload);
    render();
    setStatus(`节点「${node.name}」已刷新 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`刷新失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

function testPayload() {
  const payload = { baseUrl: baseUrlInput.value.trim() };
  if (editingId !== null) {
    payload.id = editingId;
  }
  const token = tokenInput.value.trim();
  if (token !== "") {
    payload.token = token;
  }
  return payload;
}

async function testConnection() {
  if (busy) {
    return;
  }
  const baseUrl = baseUrlInput.value.trim();
  if (baseUrl === "") {
    baseUrlInput.setAttribute("aria-invalid", "true");
    setStatus("请填写服务地址");
    baseUrlInput.focus();
    return;
  }
  baseUrlInput.removeAttribute("aria-invalid");
  busy = true;
  updateBusy();
  setStatus("正在测试连接…");
  try {
    const result = await postJson("/api/nodes/test", testPayload());
    const node = result.node ?? {};
    const hardware = result.hardware ?? {};
    const parts = [
      node.hostname,
      node.platformLabel ?? node.platform,
      node.version === null || node.version === undefined ? "" : `v${node.version}`,
      [hardware.vendorLabel ?? hardware.vendor ?? "", hardware.name ?? ""].filter((value) => typeof value === "string" && value !== "").join(" "),
      `${result.presetCount ?? 0} 个预设`,
    ].filter((value) => typeof value === "string" && value !== "");
    setStatus(`连接成功：${parts.join(" · ")}`);
  } catch (error) {
    setStatus(`连接失败：${error.message}`);
  } finally {
    busy = false;
    updateBusy();
  }
}

async function saveNode() {
  if (busy) {
    return;
  }
  const name = nameInput.value.trim();
  const baseUrl = baseUrlInput.value.trim();
  const token = tokenInput.value.trim();
  if (name === "") {
    nameInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点名称");
    nameInput.focus();
    return;
  }
  if (baseUrl === "") {
    baseUrlInput.setAttribute("aria-invalid", "true");
    setStatus("请填写服务地址");
    baseUrlInput.focus();
    return;
  }
  if (editingId === null && token === "") {
    tokenInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点令牌");
    tokenInput.focus();
    return;
  }
  nameInput.removeAttribute("aria-invalid");
  baseUrlInput.removeAttribute("aria-invalid");
  tokenInput.removeAttribute("aria-invalid");

  const payload = {
    name,
    baseUrl,
    enabled: enabledInput.checked,
  };
  if (editingId !== null) {
    payload.id = editingId;
  }
  if (token !== "") {
    payload.token = token;
  }

  busy = true;
  updateBusy();
  setStatus(editingId === null ? "正在添加节点…" : "正在保存节点…");
  try {
    const result = await postJson("/api/nodes/save", payload);
    loaded = true;
    loadError = "";
    const savedName = name;
    resetForm();
    applyNodes(result);
    render();
    setStatus(`节点「${savedName}」已保存 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`保存失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function removeNode(node) {
  if (busy) {
    return;
  }
  if (!window.confirm(`删除计算节点「${node.name}」？该节点上的远程模型会从模型选择器中移除。`)) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus(`正在删除节点「${node.name}」…`);
  try {
    const result = await postJson("/api/nodes/delete", { id: node.id });
    loaded = true;
    loadError = "";
    if (editingId === node.id) {
      resetForm();
    }
    applyNodes(result);
    render();
    setStatus(`节点「${node.name}」已删除 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`删除失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

export function startNodes() {
  buildForm();
  resetForm();
  render();
  refreshButton.addEventListener("click", () => {
    void refreshAll();
  });
  registerSettingsSection("nodes", load);
}
