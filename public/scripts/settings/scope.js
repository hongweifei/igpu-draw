// 设置范围提示：区分配置作用于当前节点、本机协调端还是账号。
//
// 左侧节点选择器始终修改账号的当前计算节点；右侧范围条说明当前页面的配置
// 会写入哪里，避免把本机运行设置误认为远程节点设置。

import { getJson, postJson } from "../core/api.js";
import { state } from "../core/store.js";
import { showToast } from "../core/toast.js";

const SECTION_SCOPES = {
  model: "node",
  directories: "node",
  engine: "node",
  downloads: "node",
  runtime: "local",
  nodes: "local",
  requests: "local",
  members: "local",
  gateway: "global",
  assistant: "account",
  web: "account",
};

const SCOPE_LABELS = {
  node: "当前节点",
  local: "本机协调端",
  global: "协调端全局",
  account: "当前账号",
  mixed: "节点与账号",
};

let nodes = [];
let activeNodeId = "local";
let currentSection = "model";
let currentModelTab = "base";
let busy = false;
let loaded = false;

const select = document.getElementById("settingsScopeSelect");
const detail = document.getElementById("settingsScopeDetail");
const badge = document.getElementById("settingsScopeBadge");
const summary = document.getElementById("settingsScopeSummary");

function activeNode() {
  return nodes.find((node) => node.id === activeNodeId) ?? nodes[0] ?? {
    id: "local",
    name: "本机节点",
    local: true,
    transport: "local",
    online: true,
  };
}

function transportLabel(node) {
  if (node.local === true || node.transport === "local") {
    return "本机";
  }
  return node.transport === "link" ? "反向连接" : "直连";
}

function online(node) {
  return node.local === true || node.online === true;
}

function readModelTab() {
  const active = document.querySelector("#modelTabs .resource-tab.active");
  return active?.dataset.tab ?? "base";
}

function scopeForCurrent() {
  if (currentSection === "model" && currentModelTab === "online") {
    return "account";
  }
  return SECTION_SCOPES[currentSection] ?? "mixed";
}

function nodeText(node) {
  return `${node.name ?? "未命名节点"} · ${transportLabel(node)}${online(node) ? "" : " · 离线"}`;
}

function renderSelect() {
  if (select === null) {
    return;
  }
  select.replaceChildren();
  for (const node of nodes) {
    const option = document.createElement("option");
    option.value = node.id;
    option.textContent = `${node.name ?? "未命名节点"}${node.local === true ? "（本机）" : ""}`;
    const disabled = node.local !== true && node.online !== true && node.id !== activeNodeId;
    option.disabled = disabled;
    select.append(option);
  }
  select.value = activeNodeId;
  select.disabled = busy || nodes.length <= 1;
}

function renderBanner() {
  if (badge === null || summary === null) {
    return;
  }
  const scope = scopeForCurrent();
  const node = activeNode();
  badge.textContent = SCOPE_LABELS[scope] ?? SCOPE_LABELS.mixed;
  badge.className = `settings-scope-badge ${scope}`;
  if (detail !== null) {
    detail.textContent = loaded
      ? `${transportLabel(node)} · ${online(node) ? "在线" : "离线"}`
      : "正在读取节点…";
  }
  if (!loaded) {
    summary.textContent = "正在读取当前计算节点…";
    return;
  }
  if (scope === "node") {
    summary.textContent = `${nodeText(node)}。此页设置作用于当前节点。`;
  } else if (scope === "local") {
    summary.textContent = activeNodeId === "local"
      ? "当前节点与本机协调端相同；此页设置只作用于本机。"
      : `当前计算节点为 ${nodeText(node)}；此页设置只作用于本机协调端，不会修改该节点。`;
  } else if (scope === "global") {
    summary.textContent = `协调端全局设置，不随当前节点切换。当前节点：${nodeText(node)}。`;
  } else if (scope === "account") {
    summary.textContent = `账号设置，不随当前节点切换。当前节点：${nodeText(node)}。`;
  } else {
    summary.textContent = `模型运行方式、LoRA 与下载跟随 ${nodeText(node)}；在线模型按账号保存。`;
  }
}

function render() {
  renderSelect();
  renderBanner();
}

async function loadScope() {
  try {
    const payload = await getJson("/api/nodes/available");
    nodes = Array.isArray(payload.nodes) && payload.nodes.length > 0 ? payload.nodes : [];
    if (typeof payload.activeNodeId === "string" && payload.activeNodeId !== "") {
      activeNodeId = payload.activeNodeId;
    }
    loaded = nodes.length > 0;
    render();
  } catch (error) {
    loaded = false;
    if (detail !== null) {
      detail.textContent = `节点读取失败：${error.message}`;
    }
    renderBanner();
  }
}

async function switchNode() {
  if (select === null || busy) {
    return;
  }
  const target = select.value;
  if (target === activeNodeId) {
    return;
  }
  if (state.busy) {
    select.value = activeNodeId;
    showToast("无法切换计算节点", { detail: "当前有作业正在运行，结束或停止后再切换", kind: "error" });
    return;
  }
  busy = true;
  select.disabled = true;
  if (detail !== null) {
    detail.textContent = "正在切换计算节点…";
  }
  try {
    const payload = await postJson("/api/nodes/active", { id: target });
    activeNodeId = typeof payload.activeNodeId === "string" ? payload.activeNodeId : target;
    if (Array.isArray(payload.nodes) && payload.nodes.length > 0) {
      nodes = payload.nodes;
    }
    loaded = true;
    render();
    document.dispatchEvent(new CustomEvent("node-changed", {
      detail: { activeNodeId, node: activeNode() },
    }));
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    select.value = activeNodeId;
    showToast("切换计算节点失败", { detail: error.message, kind: "error" });
  } finally {
    busy = false;
    render();
  }
}

export function startSettingsScope() {
  if (select === null || badge === null || summary === null) {
    return;
  }
  currentSection = document.querySelector("[data-settings-section].active")?.dataset.settingsSection ?? "model";
  currentModelTab = readModelTab();
  select.addEventListener("change", () => {
    void switchNode();
  });
  document.addEventListener("settings-section-changed", (event) => {
    if (typeof event.detail !== "string") {
      return;
    }
    currentSection = event.detail;
    currentModelTab = readModelTab();
    render();
    void loadScope();
  });
  document.addEventListener("model-tab-changed", (event) => {
    if (typeof event.detail !== "string") {
      return;
    }
    currentModelTab = event.detail;
    if (currentSection === "model") {
      renderBanner();
    }
  });
  document.addEventListener("node-changed", () => {
    void loadScope();
  });
  render();
  void loadScope();
}
