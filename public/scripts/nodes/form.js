// 节点编辑表单：添加与编辑共用一套字段，按连接方式切换可见项。

import { create, field, makeButton } from "../core/ui.js";
import { body, sections, setStatus, state, updateBusy } from "./state.js";
import { nodeTransport } from "./transport.js";

const TRANSPORT_OPTIONS = [
  ["direct", "直连"],
  ["link", "反向连接"],
];

let formTitle;
let formHint;
let form;
let nameInput;
let transportSelect;
let transportField;
let baseUrlInput;
let baseUrlField;
let tokenInput;
let tokenField;
let tokenToggle;
let linkHint;
let directHint;
let enabledInput;
let saveButton;
let testButton;
let cancelButton;
let linkTokenSection;
let serviceTokenSection;
let listSection;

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

function build({ onSave, onTest, onCancel }) {
  const card = create("section", "nodes-form-card");
  const head = create("div", "nodes-form-head");
  const copy = create("div", "nodes-form-copy");
  formTitle = create("strong", "", "添加节点");
  formHint = create("p", "hint", "填写运行 iGPU Draw 的另一台设备地址与节点服务令牌。");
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
  tokenInput.placeholder = "节点服务令牌";
  tokenInput.autocomplete = "off";

  transportSelect = create("select");
  transportSelect.name = "transport";
  for (const [value, label] of TRANSPORT_OPTIONS) {
    const option = create("option", "", label);
    option.value = value;
    transportSelect.append(option);
  }
  transportSelect.value = "direct";
  transportSelect.addEventListener("change", () => {
    if (state.editingId !== null) {
      tokenInput.value = "";
    }
    renderState();
  });

  linkHint = create(
    "p",
    "hint nodes-form-hint nodes-link-hint",
    "保存后会生成协调端地址与连接令牌；在远程设备的「设置 → 运行设置 → 本机反向连接」中填写即可连接，无需开放入站端口。",
  );
  linkHint.hidden = true;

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

  transportField = field("连接方式", transportSelect);
  const transportHint = create(
    "p",
    "hint nodes-form-hint",
    "直连需要协调端能访问节点；反向连接由节点主动连出，适合 NAT 或私有网络。",
  );
  baseUrlField = field("服务地址", baseUrlInput);
  tokenField = field("节点服务令牌", secretField(tokenInput));
  directHint = create(
    "p",
    "hint nodes-form-hint",
    "节点令牌使用远程设备的节点服务令牌：在远程设备「设置 → 节点管理」的「本机节点服务令牌」中复制后粘贴到这里；不要填写网关令牌。",
  );

  form.append(
    field("名称", nameInput),
    transportField,
    transportHint,
    baseUrlField,
    tokenField,
    directHint,
    linkHint,
    enabledRow,
  );

  const actions = create("div", "nodes-form-actions");
  saveButton = create("button", "primary small", "保存节点");
  saveButton.type = "submit";
  testButton = makeButton("测试连接", "ghost small", () => {
    void onTest();
  });
  cancelButton = makeButton("取消编辑", "ghost small", onCancel);
  actions.append(saveButton, testButton, cancelButton);
  form.append(actions);

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void onSave();
  });

  card.append(form);
  linkTokenSection = create("section", "nodes-link-card");
  linkTokenSection.hidden = true;
  serviceTokenSection = create("section", "nodes-link-card nodes-service-card");
  listSection = create("section", "nodes-list-section");
  sections.linkToken = linkTokenSection;
  sections.serviceToken = serviceTokenSection;
  sections.list = listSection;
  body.append(card, serviceTokenSection, linkTokenSection, listSection);
}

function reset() {
  state.editingId = null;
  state.editTransport = "";
  transportSelect.value = "direct";
  nameInput.value = "";
  baseUrlInput.value = "";
  tokenInput.value = "";
  tokenInput.type = "password";
  tokenInput.placeholder = "节点服务令牌";
  tokenInput.required = false;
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
  const transport = nodeTransport(node);
  state.editingId = node.id;
  state.editTransport = transport;
  transportSelect.value = transport;
  nameInput.value = node.name ?? "";
  baseUrlInput.value = node.baseUrl ?? "";
  tokenInput.value = typeof node.token === "string" ? node.token : "";
  tokenInput.type = "password";
  tokenInput.placeholder = "留空保留当前令牌";
  tokenInput.required = false;
  tokenToggle.textContent = "显示";
  enabledInput.checked = node.enabled !== false;
  nameInput.removeAttribute("aria-invalid");
  baseUrlInput.removeAttribute("aria-invalid");
  tokenInput.removeAttribute("aria-invalid");
  renderState();
  updateBusy();
  nameInput.focus();
}

function renderState() {
  const editing = state.editingId !== null;
  const link = transportSelect.value === "link";
  formTitle.textContent = editing ? "编辑节点" : "添加节点";
  if (link) {
    formHint.textContent = editing
      ? "反向连接节点由远程设备主动连出；连接令牌可在节点卡片「连接配置」查看和复制。"
      : "反向连接只需要填写名称；保存后会生成协调端地址与连接令牌，供远程设备主动连接。";
    linkHint.textContent = editing && state.editTransport === "link"
      ? "该节点由远程设备主动连接协调端；在节点卡片「连接配置」查看地址与令牌，远程设备可在「设置 → 运行设置 → 本机反向连接」中更新。"
      : "反向连接不需要填写远程地址和令牌：保存后会生成协调端地址与连接令牌，在远程设备的「设置 → 运行设置 → 本机反向连接」中填写并保存即可连接。";
  } else {
    formHint.textContent = editing
      ? "节点服务令牌可直接查看、复制或替换；保存或刷新后同步远程模型。"
      : "填写远程设备地址，并粘贴远程设备「设置 → 节点管理」中的节点服务令牌。";
  }
  baseUrlField.hidden = link;
  tokenField.hidden = link && !(editing && state.editTransport === "link");
  tokenField.firstElementChild.textContent = link ? "连接令牌" : "节点服务令牌";
  tokenInput.readOnly = link;
  directHint.hidden = link;
  linkHint.hidden = !link;
  testButton.hidden = link;
  saveButton.textContent = link && !editing ? "保存并生成连接配置" : "保存节点";
  if (link) {
    tokenInput.placeholder = "连接令牌";
  } else {
    tokenInput.placeholder = editing ? "留空保留当前令牌" : "远程设备「设置 → 节点管理」中的节点服务令牌";
  }
  tokenInput.required = !link && !editing;
  cancelButton.hidden = !editing;
}

function testPayload() {
  const payload = { baseUrl: baseUrlInput.value.trim() };
  if (state.editingId !== null) {
    payload.id = state.editingId;
  }
  const token = tokenInput.value.trim();
  if (token !== "") {
    payload.token = token;
  }
  return payload;
}

// 校验表单并生成保存请求；校验失败时就地提示并聚焦字段。
function collectSave() {
  const name = nameInput.value.trim();
  const transport = transportSelect.value === "link" ? "link" : "direct";
  const direct = transport === "direct";
  const baseUrl = direct ? baseUrlInput.value.trim() : "";
  const token = direct ? tokenInput.value.trim() : "";
  if (name === "") {
    nameInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点名称");
    nameInput.focus();
    return null;
  }
  if (direct && baseUrl === "") {
    baseUrlInput.setAttribute("aria-invalid", "true");
    setStatus("请填写服务地址");
    baseUrlInput.focus();
    return null;
  }
  if (direct && (state.editingId === null || state.editTransport !== "direct") && token === "") {
    tokenInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点服务令牌");
    tokenInput.focus();
    return null;
  }
  nameInput.removeAttribute("aria-invalid");
  baseUrlInput.removeAttribute("aria-invalid");
  tokenInput.removeAttribute("aria-invalid");

  const payload = {
    name,
    transport,
    enabled: enabledInput.checked,
  };
  if (direct) {
    payload.baseUrl = baseUrl;
    if (token !== "") {
      payload.token = token;
    }
  }
  if (state.editingId !== null) {
    payload.id = state.editingId;
  }
  return payload;
}

export const nodesForm = {
  build,
  reset,
  startEdit,
  renderState,
  testPayload,
  collectSave,
  transportValue: () => transportSelect.value,
  baseUrlValue: () => baseUrlInput.value.trim(),
  markBaseUrlInvalid: (invalid) => {
    if (invalid) {
      baseUrlInput.setAttribute("aria-invalid", "true");
    } else {
      baseUrlInput.removeAttribute("aria-invalid");
    }
  },
  focusBaseUrl: () => baseUrlInput.focus(),
};
