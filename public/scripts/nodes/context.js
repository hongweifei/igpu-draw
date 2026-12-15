// 顶栏计算节点切换器：每个账号维护自己的当前节点，切换后刷新工作区数据。

import { getJson, postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { state } from "../core/store.js";
import { create } from "../core/ui.js";

const LOCAL_FALLBACK = {
  id: "local",
  name: "本机节点",
  local: true,
  transport: "local",
  enabled: true,
  online: true,
};

let nodes = [LOCAL_FALLBACK];
let activeNodeId = "local";
let error = "";
let panelMessage = "";
let switching = false;
let started = false;
let refreshInFlight = null;

let toggle = null;
let panel = null;
let nameNode = null;
let stateNode = null;
let dot = null;

function nodeTransport(node) {
  if (node.local === true || node.transport === "local") {
    return "local";
  }
  return node.transport === "link" ? "link" : "direct";
}

function transportLabel(node) {
  const transport = nodeTransport(node);
  if (transport === "local") {
    return "本机";
  }
  return transport === "link" ? "反向连接" : "直连";
}

function isNodeOnline(node) {
  return node.local === true || node.online === true || node.status?.online === true;
}

function activeNode() {
  return nodes.find((node) => node.id === activeNodeId) ?? nodes[0] ?? LOCAL_FALLBACK;
}

function badge(text, className) {
  return create("span", `nodes-badge ${className}`, text);
}

function renderTrigger() {
  if (toggle === null || nameNode === null || stateNode === null || dot === null) {
    return;
  }
  const node = activeNode();
  const online = isNodeOnline(node);
  const label = nodeTransport(node) === "local"
    ? "本机"
    : online
      ? "在线"
      : "离线";
  nameNode.textContent = node.name ?? (node.local === true ? "本机节点" : "计算节点");
  stateNode.textContent = label;
  dot.classList.toggle("local", nodeTransport(node) === "local");
  dot.classList.toggle("online", nodeTransport(node) !== "local" && online);
  dot.classList.toggle("offline", nodeTransport(node) !== "local" && !online);
  toggle.title = `当前计算节点：${node.name ?? "节点"}（${label}）`;
  toggle.setAttribute("aria-label", `当前计算节点：${node.name ?? "节点"}（${label}），点击切换`);
}

function renderPanel() {
  if (panel === null) {
    return;
  }
  panel.replaceChildren();

  const head = create("div", "node-switcher-head");
  head.append(create("strong", "", "计算节点"));
  head.append(create("span", "hint", "模型、LoRA、目录、引擎、下载、工作流与内容库结果跟随当前节点；本机运行设置、节点管理与账号设置留在协调端"));
  panel.append(head);

  if (error !== "") {
    panel.append(create("p", "node-switcher-status error", `读取节点列表失败：${error}`));
  } else if (panelMessage !== "") {
    panel.append(create("p", "node-switcher-status", panelMessage));
  }

  const list = create("div", "node-switcher-list");
  list.setAttribute("role", "presentation");
  for (const node of nodes) {
    const current = node.id === activeNodeId;
    const online = isNodeOnline(node);
    const enabled = node.enabled !== false;
    const transport = nodeTransport(node);
    const item = create("button", "node-switcher-item");
    item.type = "button";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(current));
    item.classList.toggle("current", current);
    const blocked = !current && (switching || !enabled || (!online && node.local !== true));
    item.disabled = blocked;
    if (current) {
      item.title = "当前计算节点";
    } else if (!enabled) {
      item.title = "节点已停用";
    } else if (!online && node.local !== true) {
      item.title = "节点离线，暂时无法切换";
    } else {
      item.title = `切换到节点「${node.name ?? "未命名节点"}」`;
    }

    const copy = create("span", "node-switcher-item-copy");
    copy.append(create("strong", "", node.name ?? "未命名节点"));
    const badges = create("span", "node-switcher-item-badges");
    const transportClass = transport === "local" ? "local" : `transport ${transport}`;
    badges.append(badge(transportLabel(node), transportClass));
    badges.append(badge(online ? "在线" : "离线", online ? "online" : "offline"));
    if (current) {
      badges.append(badge("当前", "current"));
    }
    copy.append(badges);
    item.append(copy);
    if (current) {
      item.append(create("span", "node-switcher-check", "✓"));
    }
    item.addEventListener("click", () => {
      void switchActiveNode(node.id);
    });
    list.append(item);
  }
  panel.append(list);
}

function render() {
  renderTrigger();
  renderPanel();
}

function close() {
  if (panel === null || toggle === null) {
    return;
  }
  panel.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
}

function open() {
  if (panel === null || toggle === null) {
    return;
  }
  panel.hidden = false;
  toggle.setAttribute("aria-expanded", "true");
  panelMessage = "";
  renderPanel();
  void refreshNodeSwitcher();
}

export function refreshNodeSwitcher() {
  if (refreshInFlight !== null) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      const payload = await getJson("/api/nodes/available");
      const list = Array.isArray(payload.nodes) && payload.nodes.length > 0 ? payload.nodes : [LOCAL_FALLBACK];
      nodes = list;
      if (typeof payload.activeNodeId === "string" && payload.activeNodeId !== "") {
        activeNodeId = payload.activeNodeId;
      }
      if (!nodes.some((node) => node.id === activeNodeId)) {
        activeNodeId = nodes.some((node) => node.id === "local") ? "local" : nodes[0].id;
      }
      error = "";
      render();
      return payload;
    } catch (failure) {
      error = failure.message;
      if (!nodes.some((node) => node.id === activeNodeId)) {
        nodes = [LOCAL_FALLBACK];
        activeNodeId = "local";
      }
      render();
      return null;
    }
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function switchActiveNode(id) {
  if (typeof id !== "string" || id === "") {
    return { ok: false, message: "缺少节点标识" };
  }
  const target = nodes.find((node) => node.id === id);
  if (id === activeNodeId) {
    close();
    return { ok: true, message: `当前已是「${target?.name ?? "该节点"}」` };
  }
  if (switching) {
    return { ok: false, message: "正在切换计算节点，请稍候" };
  }
  if (state.busy) {
    const message = "当前有作业正在运行，结束或停止后再切换计算节点";
    setStatus("无法切换计算节点", message);
    panelMessage = message;
    renderPanel();
    return { ok: false, message };
  }

  switching = true;
  panelMessage = "正在切换计算节点…";
  renderPanel();
  try {
    const payload = await postJson("/api/nodes/active", { id });
    activeNodeId = typeof payload.activeNodeId === "string" ? payload.activeNodeId : id;
    if (Array.isArray(payload.nodes) && payload.nodes.length > 0) {
      nodes = payload.nodes;
    }
    error = "";
    panelMessage = "";
    switching = false;
    const switched = activeNode();
    render();
    close();
    setStatus("已切换计算节点", switched?.name ?? id);
    document.dispatchEvent(new CustomEvent("node-changed", { detail: { activeNodeId, node: switched } }));
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
    return { ok: true, message: `已切换到节点「${switched?.name ?? id}」` };
  } catch (failure) {
    const message = `切换计算节点失败：${failure.message}`;
    setStatus("切换计算节点失败", failure.message);
    panelMessage = message;
    return { ok: false, message };
  } finally {
    switching = false;
    render();
  }
}

export function startNodeContext() {
  toggle = document.getElementById("nodeSwitcherToggle");
  panel = document.getElementById("nodeSwitcherPanel");
  nameNode = document.getElementById("nodeSwitcherName");
  stateNode = document.getElementById("nodeSwitcherState");
  dot = document.getElementById("nodeSwitcherDot");
  if (toggle === null || panel === null) {
    return Promise.resolve(null);
  }
  if (!started) {
    started = true;
    toggle.addEventListener("click", (event) => {
      event.stopPropagation();
      if (panel.hidden) {
        open();
      } else {
        close();
      }
    });
    document.addEventListener("click", (event) => {
      if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) {
        close();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        close();
        toggle.focus();
      }
    });
    document.addEventListener("inspector-drawer-open", close);
    document.addEventListener("model-catalog-changed", () => {
      void refreshNodeSwitcher();
    });
    document.addEventListener("catalog-updated", () => {
      void refreshNodeSwitcher();
    });
  }
  render();
  return refreshNodeSwitcher();
}
