// 节点管理页的共享状态、容器引用与汇总文案。

export const body = document.getElementById("nodesBody");
const statusElement = document.getElementById("nodesStatus");
export const refreshButton = document.getElementById("nodesRefresh");

export const state = {
  nodes: [],
  users: [],
  serviceToken: "",
  serviceOwner: null,
  activeNodeId: "local",
  editingId: null,
  editTransport: "",
  busy: false,
  loaded: false,
  loadError: "",
  pendingLink: null,
};

export const sections = {
  linkToken: null,
  serviceToken: null,
  list: null,
};

export function setStatus(text) {
  statusElement.textContent = text;
}

export function memberUsers() {
  return state.users.filter((user) => user.role !== "admin" && user.disabled !== true);
}

export function updateBusy() {
  for (const button of body.querySelectorAll("button")) {
    button.disabled = state.busy;
  }
  refreshButton.disabled = state.busy;
}

export function summaryText() {
  const online = state.nodes.filter((node) => node.enabled !== false && node.status?.online === true).length;
  if (state.nodes.length === 0) {
    return "尚未配置计算节点";
  }
  return `${state.nodes.length} 个节点 · ${online} 在线`;
}
