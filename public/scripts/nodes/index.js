// 计算节点设置：管理员维护远程 iGPU Draw 节点，保存后刷新模型目录。
//
// 节点服务令牌只在创建或更换时提交；编辑时留空表示保留服务端已保存的令牌。

import { getJson, postJson } from "../core/api.js";
import { formatBytes } from "../core/format.js";
import { create, makeButton } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";
import { switchActiveNode } from "./context.js";

const body = document.getElementById("nodesBody");
const status = document.getElementById("nodesStatus");
const refreshButton = document.getElementById("nodesRefresh");

let nodes = [];
let users = [];
let serviceToken = "";
let serviceOwner = null;
let activeNodeId = "local";
let editingId = null;
let busy = false;
let loaded = false;
let loadError = "";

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
let editTransport = "";
let pendingLink = null;

const TRANSPORT_LABELS = {
  direct: "直连",
  link: "反向连接",
  local: "本机",
};

function nodeTransport(node) {
  if (node.local === true || node.transport === "local") {
    return "local";
  }
  return node.transport === "link" ? "link" : "direct";
}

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
  for (const [value, label] of [["direct", TRANSPORT_LABELS.direct], ["link", TRANSPORT_LABELS.link]]) {
    const option = create("option", "", label);
    option.value = value;
    transportSelect.append(option);
  }
  transportSelect.value = "direct";
  transportSelect.addEventListener("change", () => {
    if (editingId !== null) {
      tokenInput.value = "";
    }
    renderFormState();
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
  linkTokenSection = create("section", "nodes-link-card");
  linkTokenSection.hidden = true;
  serviceTokenSection = create("section", "nodes-link-card nodes-service-card");
  listSection = create("section", "nodes-list-section");
  body.append(card, serviceTokenSection, linkTokenSection, listSection);
}

function resetForm() {
  editingId = null;
  editTransport = "";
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
  editingId = node.id;
  editTransport = transport;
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
  renderFormState();
  updateBusy();
  nameInput.focus();
}

function renderFormState() {
  const editing = editingId !== null;
  const link = transportSelect.value === "link";
  formTitle.textContent = editing ? "编辑节点" : "添加节点";
  if (link) {
    formHint.textContent = editing
      ? "反向连接节点由远程设备主动连出；连接令牌可在节点卡片「连接配置」查看和复制。"
      : "反向连接只需要填写名称；保存后会生成协调端地址与连接令牌，供远程设备主动连接。";
    linkHint.textContent = editing && editTransport === "link"
      ? "该节点由远程设备主动连接协调端；在节点卡片「连接配置」查看地址与令牌，远程设备可在「设置 → 运行设置 → 本机反向连接」中更新。"
      : "反向连接不需要填写远程地址和令牌：保存后会生成协调端地址与连接令牌，在远程设备的「设置 → 运行设置 → 本机反向连接」中填写并保存即可连接。";
  } else {
    formHint.textContent = editing
      ? "节点服务令牌可直接查看、复制或替换；保存或刷新后同步远程模型。"
      : "填写远程设备地址，并粘贴远程设备「设置 → 节点管理」中的节点服务令牌。";
  }
  baseUrlField.hidden = link;
  tokenField.hidden = link && !(editing && editTransport === "link");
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

function transportBadge(transport) {
  if (transport === "local") {
    return create("span", "nodes-badge local", "本机");
  }
  if (transport === "link") {
    return create("span", "nodes-badge transport link", "反向连接");
  }
  return create("span", "nodes-badge transport direct", "直连");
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

function hardwareModel(hardware) {
  const vendor = hardware.vendorLabel ?? hardware.vendor ?? "";
  const name = hardware.name ?? "";
  if (name === "") {
    return vendor;
  }
  if (vendor === "" || name.toLowerCase().startsWith(vendor.toLowerCase())) {
    return name;
  }
  return `${vendor} ${name}`;
}

function hardwareLine(node) {
  const hardware = node.hardware;
  if (hardware === null || hardware === undefined) {
    return "";
  }
  const model = hardwareModel(hardware);
  const memory = typeof hardware.memoryBytes === "number" && hardware.memoryBytes > 0
    ? `${formatBytes(hardware.memoryBytes)} 内存`
    : "";
  return [model, memory].filter((value) => value !== "").join(" · ");
}

function buildNodeCard(node) {
  const transport = nodeTransport(node);
  const local = transport === "local";
  const link = transport === "link";
  const current = node.id === activeNodeId;
  const online = local || node.status?.online === true;
  const enabled = node.enabled !== false;
  const card = create("article", "nodes-card");
  if (local) {
    card.classList.add("local");
  }
  if (current) {
    card.classList.add("current");
  }
  if (node.enabled === false) {
    card.classList.add("disabled");
  }

  const head = create("div", "nodes-card-head");
  const title = create("div", "nodes-card-title");
  title.append(create("strong", "", node.name ?? "未命名节点"));
  const badges = create("div", "nodes-card-badges");
  badges.append(transportBadge(transport));
  badges.append(statusBadge(node));
  if (current) {
    badges.append(create("span", "nodes-badge current", "当前节点"));
  }
  if (node.enabled === false) {
    badges.append(create("span", "nodes-badge muted", "未启用"));
  }
  title.append(badges);
  head.append(title);

  const actions = create("div", "nodes-card-actions");
  const use = makeButton(current ? "当前节点" : "使用此节点", current ? "ghost tiny" : "primary tiny", () => {
    void switchToNode(node);
  });
  use.disabled = busy || current || !enabled || (!online && !local);
  if (current) {
    use.title = "当前计算节点";
  } else if (!enabled) {
    use.title = "节点已停用";
  } else if (!online && !local) {
    use.title = "节点离线，暂时无法切换";
  } else {
    use.title = `切换到节点「${node.name ?? "未命名节点"}」`;
  }
  actions.append(use);
  if (!local) {
    const edit = makeButton("编辑", "ghost tiny", () => {
      startEdit(node);
    });
    const refresh = makeButton("刷新", "ghost tiny", () => {
      void refreshOne(node);
    });
    edit.disabled = busy;
    refresh.disabled = busy;
    actions.append(edit, refresh);
    if (link) {
      const config = makeButton("连接配置", "ghost tiny", () => {
        showLinkConfig(node);
      });
      config.disabled = busy;
      const rotate = makeButton("重新生成连接令牌", "ghost tiny", () => {
        void rotateLinkToken(node);
      });
      rotate.disabled = busy;
      actions.append(config, rotate);
    } else {
      const token = typeof node.token === "string" ? node.token : "";
      const copyToken = makeButton("复制令牌", "ghost tiny", () => {
        if (token === "") {
          setStatus("该节点尚未保存节点服务令牌");
          return;
        }
        copyText(token, "节点服务令牌");
      });
      copyToken.title = token === "" ? "尚未保存节点服务令牌" : "复制已保存的节点服务令牌";
      actions.append(copyToken);
    }
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      void removeNode(node);
    });
    remove.disabled = busy;
    actions.append(remove);
  }
  head.append(actions);
  card.append(head);

  const url = create("div", "nodes-card-url");
  if (link) {
    url.append(create("span", "field-label", "连接方式"), create("span", "nodes-connection", "由节点主动连接协调端"));
  } else if (local) {
    url.append(create("span", "field-label", "连接方式"), create("span", "nodes-connection", "本机"));
  } else {
    url.append(create("span", "field-label", "服务地址"), create("code", "", node.baseUrl ?? ""));
  }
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
    details.append(create("p", "nodes-meta", `${link ? "最近连接" : "最近检测"}：${fetchedAt}`));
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
      const details = [label, preset.channelLabel ?? "", (preset.forwardDepth ?? 0) > 0 ? "转发" : ""]
        .filter((value) => value !== "");
      chip.textContent = details.join(" · ");
      chip.title = label;
      presets.append(chip);
    }
    card.append(presets);
  }
  if (!local) {
    card.append(buildGrantSection(node));
  }
  return card;
}

function memberUsers() {
  return users.filter((user) => user.role !== "admin" && user.disabled !== true);
}

async function saveNodeGrants(node, checkboxes) {
  if (busy) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus(`正在保存节点「${node.name}」的授权…`);
  try {
    const selected = [...checkboxes]
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value);
    const payload = await postJson("/api/nodes/grants", { id: node.id, users: selected });
    applyNodes(payload);
    render();
    setStatus(`节点「${node.name}」的授权已保存 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`保存节点授权失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

function buildGrantSection(node) {
  const details = create("details", "nodes-grants");
  const granted = new Set(Array.isArray(node.grants) ? node.grants : []);
  const members = memberUsers();
  const summary = create("summary", "", "");
  summary.append(
    create("span", "", "成员授权"),
    create("span", "counter", `${granted.size} 个成员`),
  );
  details.append(summary);
  details.append(create(
    "p",
    "hint",
    "管理员始终可以使用全部节点。成员需要在这里明确授权，授权只决定节点访问，不改变内容库归属。",
  ));
  if (members.length === 0) {
    details.append(create("p", "nodes-empty", "当前没有可授权的成员账号。"));
    return details;
  }
  const list = create("div", "nodes-grant-list");
  for (const member of members) {
    const row = create("label", "nodes-grant");
    const checkbox = create("input");
    checkbox.type = "checkbox";
    checkbox.value = member.id;
    checkbox.checked = granted.has(member.id);
    row.append(checkbox, create("span", "", member.name));
    list.append(row);
  }
  const save = makeButton("保存授权", "ghost tiny", () => {
    void saveNodeGrants(node, list.querySelectorAll("input[type=checkbox]"));
  });
  details.append(list, save);
  return details;
}


function copyText(text, label) {
  void navigator.clipboard.writeText(text)
    .then(() => setStatus(`${label}已复制`))
    .catch((error) => setStatus(`复制失败：${error.message}`));
}

function linkConfigText(token, address = window.location.origin) {
  return `协调端地址：${address}\n连接令牌：${token}`;
}

function showLinkConfig(node) {
  const token = typeof node.token === "string" ? node.token : "";
  if (token === "") {
    setStatus("连接令牌缺失，请重新生成连接令牌");
    return;
  }
  pendingLink = {
    token,
    name: node.name,
    id: node.id,
    address: pendingLink?.id === node.id ? pendingLink.address : window.location.origin,
  };
  renderLinkToken();
  linkTokenSection.scrollIntoView({ block: "nearest" });
}

function renderLinkToken() {
  if (linkTokenSection === null) {
    return;
  }
  linkTokenSection.replaceChildren();
  if (pendingLink === null) {
    linkTokenSection.hidden = true;
    return;
  }
  linkTokenSection.hidden = false;

  const head = create("div", "nodes-link-head");
  const title = create("div", "nodes-link-title");
  title.append(create("strong", "", "反向连接配置"));
  title.append(create("span", "nodes-badge", "可随时复制"));
  head.append(title);
  linkTokenSection.append(head);

  linkTokenSection.append(create(
    "p",
    "hint",
    `节点「${pendingLink.name}」的反向连接配置。在远程设备打开 iGPU Draw，进入「设置 → 运行设置 → 本机反向连接」，填写下面的协调端地址与连接令牌并保存。`,
  ));
  linkTokenSection.append(create(
    "p",
    "hint",
    "远程设备必须能访问这个地址；如果当前页面通过 localhost 打开，请把协调端地址改成远程设备可访问的主机名或 IP。",
  ));
  linkTokenSection.append(create(
    "p",
    "nodes-link-warning",
    "连接令牌可随时在节点卡片「连接配置」查看；「重新生成连接令牌」会生成新令牌，旧令牌会立即失效。",
  ));

  const addressInput = create("input");
  addressInput.type = "url";
  addressInput.value = pendingLink.address;
  addressInput.placeholder = "http://<协调端地址>:8765";
  addressInput.addEventListener("input", () => {
    pendingLink.address = addressInput.value.trim() || window.location.origin;
  });

  const rows = create("div", "nodes-link-env");
  const addressRow = create("div", "nodes-link-row");
  addressRow.append(
    create("span", "field-label", "协调端地址"),
    addressInput,
    makeButton("复制地址", "ghost tiny", () => {
      const address = addressInput.value.trim() || window.location.origin;
      pendingLink.address = address;
      copyText(address, "协调端地址");
    }),
  );
  const tokenRow = create("div", "nodes-link-row");
  tokenRow.append(
    create("span", "field-label", "连接令牌"),
    create("code", "nodes-link-token", pendingLink.token),
    makeButton("复制令牌", "ghost tiny", () => copyText(pendingLink.token, "连接令牌")),
  );
  rows.append(addressRow, tokenRow);
  linkTokenSection.append(rows);

  const actions = create("div", "nodes-link-actions");
  actions.append(
    makeButton("复制地址与令牌", "primary small", () => {
      const address = addressInput.value.trim() || window.location.origin;
      pendingLink.address = address;
      copyText(linkConfigText(pendingLink.token, address), "连接配置");
    }),
    makeButton("收起配置", "ghost small", () => {
      pendingLink = null;
      renderLinkToken();
      setStatus("已收起连接配置");
    }),
  );
  linkTokenSection.append(actions);
}

function renderServiceToken() {
  if (serviceTokenSection === null) {
    return;
  }
  serviceTokenSection.replaceChildren();
  const head = create("div", "nodes-link-head");
  const title = create("div", "nodes-link-title");
  title.append(create("strong", "", "本机节点服务令牌"));
  title.append(create("span", "nodes-badge", "仅管理员可见"));
  head.append(title);
  serviceTokenSection.append(head);
  serviceTokenSection.append(create(
    "p",
    "hint",
    "其他协调端把本机添加为直连节点时，需要复制这里的节点服务令牌。它不是网关令牌，不能用于 /v1 接口。",
  ));
  if (serviceOwner !== null) {
      serviceTokenSection.append(create("p", "hint", `节点固定执行账号：${serviceOwner.name}。该账号提供节点级执行上下文；模型、工作流与目录按机器共享，协调端请求账号仍保存自己的生成结果。`));
  }
  if (serviceToken === "") {
    serviceTokenSection.append(create("p", "nodes-empty", "正在读取节点服务令牌…"));
    return;
  }
  const row = create("div", "nodes-link-row");
  row.append(
    create("span", "field-label", "服务令牌"),
    create("code", "nodes-link-token", serviceToken),
    makeButton("复制令牌", "ghost tiny", () => copyText(serviceToken, "节点服务令牌")),
  );
  serviceTokenSection.append(row);
  serviceTokenSection.append(create(
    "p",
    "nodes-link-warning",
    "重新生成后，所有使用旧令牌的直连协调端都会断开，需要重新填写节点服务令牌。反向连接使用独立的连接令牌，不受影响。",
  ));
  serviceTokenSection.append(makeButton("重新生成节点服务令牌", "ghost small", () => {
    void rotateServiceToken();
  }));
}

async function rotateServiceToken() {
  if (busy) {
    return;
  }
  if (!window.confirm("重新生成节点服务令牌？所有使用旧令牌的直连协调端都会断开。")) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus("正在重新生成节点服务令牌…");
  try {
    const result = await postJson("/api/nodes/service-token", {});
    if (typeof result.token === "string" && result.token !== "") {
      serviceToken = result.token;
    }
    serviceOwner = result.owner ?? serviceOwner;
    renderServiceToken();
    setStatus("节点服务令牌已重新生成");
  } catch (error) {
    setStatus(`重新生成节点服务令牌失败：${error.message}`);
  } finally {
    busy = false;
    updateBusy();
  }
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
    listSection.append(create("p", "nodes-empty", "当前没有可用的计算节点。"));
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
  renderServiceToken();
  renderLinkToken();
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
  if (typeof payload?.activeNodeId === "string" && payload.activeNodeId !== "") {
    activeNodeId = payload.activeNodeId;
  }
  if (Array.isArray(payload?.nodes)) {
    nodes = payload.nodes;
  }
  if (!nodes.some((node) => node.id === activeNodeId)) {
    activeNodeId = "local";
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
    const [payload, userPayload, tokenPayload] = await Promise.all([
      getJson("/api/nodes"),
      getJson("/api/users"),
      getJson("/api/nodes/service-token"),
    ]);
    nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
    users = Array.isArray(userPayload.users) ? userPayload.users : [];
    serviceToken = typeof tokenPayload.token === "string" ? tokenPayload.token : "";
    serviceOwner = tokenPayload.owner ?? null;
    if (typeof payload.activeNodeId === "string" && payload.activeNodeId !== "") {
      activeNodeId = payload.activeNodeId;
    }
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
    const suffix = nodeTransport(node) === "link" ? "（反向连接节点可能尚未连接协调端）" : "";
    setStatus(`刷新失败：${error.message}${suffix}`);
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
  if (transportSelect.value !== "direct") {
    setStatus("反向连接节点由远程设备主动连接，无需测试入站地址");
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
      hardwareModel(hardware),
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
  const transport = transportSelect.value === "link" ? "link" : "direct";
  const direct = transport === "direct";
  const baseUrl = direct ? baseUrlInput.value.trim() : "";
  const token = direct ? tokenInput.value.trim() : "";
  if (name === "") {
    nameInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点名称");
    nameInput.focus();
    return;
  }
  if (direct && baseUrl === "") {
    baseUrlInput.setAttribute("aria-invalid", "true");
    setStatus("请填写服务地址");
    baseUrlInput.focus();
    return;
  }
  if (direct && (editingId === null || editTransport !== "direct") && token === "") {
    tokenInput.setAttribute("aria-invalid", "true");
    setStatus("请填写节点服务令牌");
    tokenInput.focus();
    return;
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
  if (editingId !== null) {
    payload.id = editingId;
  }

  busy = true;
  updateBusy();
  setStatus(editingId === null ? "正在添加节点…" : "正在保存节点…");
  try {
    const result = await postJson("/api/nodes/save", payload);
    loaded = true;
    loadError = "";
    const savedName = name;
    const generated = typeof result.linkToken === "string" && result.linkToken !== "";
    const savedNode = generated && Array.isArray(result.nodes)
      ? result.nodes.find((node) => nodeTransport(node) === "link" && node.name === savedName)
      : null;
    resetForm();
    applyNodes(result);
    if (generated) {
      pendingLink = {
        token: result.linkToken,
        name: savedName,
        id: savedNode?.id ?? null,
        address: pendingLink?.id === (savedNode?.id ?? null) ? pendingLink.address : window.location.origin,
      };
    }
    render();
    setStatus(generated
      ? `节点「${savedName}」已保存，连接令牌已生成 · ${summaryText()}`
      : `节点「${savedName}」已保存 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`保存失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function rotateLinkToken(node) {
  if (busy) {
    return;
  }
  if (!window.confirm(`重新生成「${node.name}」的连接令牌？旧令牌会立即失效，远程设备需要填写新的连接令牌。`)) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus(`正在重新生成「${node.name}」的连接令牌…`);
  try {
    const result = await postJson("/api/nodes/link-token", { id: node.id });
    loaded = true;
    loadError = "";
    applyNodes(result);
    const token = typeof result.linkToken === "string" ? result.linkToken : "";
    if (token !== "") {
      pendingLink = {
        token,
        name: node.name,
        id: node.id,
        address: pendingLink?.id === node.id ? pendingLink.address : window.location.origin,
      };
    }
    render();
    setStatus(token === ""
      ? `节点「${node.name}」的连接令牌已重新生成`
      : `节点「${node.name}」的连接令牌已重新生成，旧令牌已失效`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`重新生成连接令牌失败：${error.message}`);
  } finally {
    busy = false;
    render();
  }
}

async function switchToNode(node) {
  if (busy || node.id === activeNodeId) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus(`正在切换到节点「${node.name}」…`);
  try {
    const result = await switchActiveNode(node.id);
    if (result.ok) {
      activeNodeId = node.id;
    }
    setStatus(result.message);
  } catch (error) {
    setStatus(`切换失败：${error.message}`);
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
    if (pendingLink !== null && pendingLink.id === node.id) {
      pendingLink = null;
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
