// 计算节点设置：管理员维护远程 iGPU Draw 节点，保存后刷新模型目录。
//
// 节点服务令牌只在创建或更换时提交；编辑时留空表示保留服务端已保存的令牌。

import { getJson, postJson } from "../core/api.js";
import { copyText } from "../core/clipboard.js";
import { registerSettingsSection } from "../settings/index.js";
import { switchActiveNode } from "./context.js";
import { nodesForm } from "./form.js";
import { renderLinkToken, renderList, renderServiceToken } from "./sections.js";
import { refreshButton, sections, setStatus, state, summaryText, updateBusy } from "./state.js";
import { hardwareModel, nodeTransport } from "./transport.js";

function render() {
  nodesForm.renderState();
  renderServiceToken(actions);
  renderLinkToken(actions);
  renderList(actions);
  updateBusy();
}

function copy(text, label) {
  void copyText(text)
    .then(() => setStatus(`${label}已复制`))
    .catch((error) => setStatus(`复制失败：${error.message}`));
}

function applyNodes(payload) {
  if (typeof payload?.activeNodeId === "string" && payload.activeNodeId !== "") {
    state.activeNodeId = payload.activeNodeId;
  }
  if (Array.isArray(payload?.nodes)) {
    state.nodes = payload.nodes;
  }
  if (!state.nodes.some((node) => node.id === state.activeNodeId)) {
    state.activeNodeId = "local";
  }
  if (state.editingId !== null && !state.nodes.some((node) => node.id === state.editingId)) {
    nodesForm.reset();
  }
}

async function load() {
  if (state.busy) {
    return;
  }
  state.loaded = false;
  state.loadError = "";
  setStatus("正在读取计算节点…");
  render();
  try {
    const [payload, userPayload, tokenPayload] = await Promise.all([
      getJson("/api/nodes"),
      getJson("/api/users"),
      getJson("/api/nodes/service-token"),
    ]);
    state.nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
    state.users = Array.isArray(userPayload.users) ? userPayload.users : [];
    state.serviceToken = typeof tokenPayload.token === "string" ? tokenPayload.token : "";
    state.serviceOwner = tokenPayload.owner ?? null;
    if (typeof payload.activeNodeId === "string" && payload.activeNodeId !== "") {
      state.activeNodeId = payload.activeNodeId;
    }
    state.loaded = true;
    render();
    setStatus(summaryText());
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    state.nodes = [];
    state.loaded = true;
    state.loadError = error.message;
    render();
    setStatus(`计算节点读取失败：${error.message}`);
  }
}

async function refreshAll() {
  if (state.busy) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus("正在刷新全部节点…");
  try {
    const payload = await postJson("/api/nodes/refresh", {});
    state.loaded = true;
    state.loadError = "";
    applyNodes(payload);
    render();
    setStatus(summaryText());
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`刷新失败：${error.message}`);
  } finally {
    state.busy = false;
    render();
  }
}

async function refreshOne(node) {
  if (state.busy) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus(`正在刷新节点「${node.name}」…`);
  try {
    const payload = await postJson("/api/nodes/refresh", { id: node.id });
    state.loaded = true;
    applyNodes(payload);
    render();
    setStatus(`节点「${node.name}」已刷新 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    const suffix = nodeTransport(node) === "link" ? "（反向连接节点可能尚未连接协调端）" : "";
    setStatus(`刷新失败：${error.message}${suffix}`);
  } finally {
    state.busy = false;
    render();
  }
}

async function testConnection() {
  if (state.busy) {
    return;
  }
  if (nodesForm.transportValue() !== "direct") {
    setStatus("反向连接节点由远程设备主动连接，无需测试入站地址");
    return;
  }
  if (nodesForm.baseUrlValue() === "") {
    nodesForm.markBaseUrlInvalid(true);
    setStatus("请填写服务地址");
    nodesForm.focusBaseUrl();
    return;
  }
  nodesForm.markBaseUrlInvalid(false);
  state.busy = true;
  updateBusy();
  setStatus("正在测试连接…");
  try {
    const result = await postJson("/api/nodes/test", nodesForm.testPayload());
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
    state.busy = false;
    updateBusy();
  }
}

async function saveNode() {
  if (state.busy) {
    return;
  }
  const payload = nodesForm.collectSave();
  if (payload === null) {
    return;
  }

  const savedName = payload.name;
  state.busy = true;
  updateBusy();
  setStatus(state.editingId === null ? "正在添加节点…" : "正在保存节点…");
  try {
    const result = await postJson("/api/nodes/save", payload);
    state.loaded = true;
    state.loadError = "";
    const generated = typeof result.linkToken === "string" && result.linkToken !== "";
    const savedNode = generated && Array.isArray(result.nodes)
      ? result.nodes.find((node) => nodeTransport(node) === "link" && node.name === savedName)
      : null;
    nodesForm.reset();
    applyNodes(result);
    if (generated) {
      state.pendingLink = {
        token: result.linkToken,
        name: savedName,
        id: savedNode?.id ?? null,
        address: state.pendingLink?.id === (savedNode?.id ?? null) ? state.pendingLink.address : window.location.origin,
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
    state.busy = false;
    render();
  }
}

async function rotateLinkToken(node) {
  if (state.busy) {
    return;
  }
  if (!window.confirm(`重新生成「${node.name}」的连接令牌？旧令牌会立即失效，远程设备需要填写新的连接令牌。`)) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus(`正在重新生成「${node.name}」的连接令牌…`);
  try {
    const result = await postJson("/api/nodes/link-token", { id: node.id });
    state.loaded = true;
    state.loadError = "";
    applyNodes(result);
    const token = typeof result.linkToken === "string" ? result.linkToken : "";
    if (token !== "") {
      state.pendingLink = {
        token,
        name: node.name,
        id: node.id,
        address: state.pendingLink?.id === node.id ? state.pendingLink.address : window.location.origin,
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
    state.busy = false;
    render();
  }
}

async function switchToNode(node) {
  if (state.busy || node.id === state.activeNodeId) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus(`正在切换到节点「${node.name}」…`);
  try {
    const result = await switchActiveNode(node.id);
    if (result.ok) {
      state.activeNodeId = node.id;
    }
    setStatus(result.message);
  } catch (error) {
    setStatus(`切换失败：${error.message}`);
  } finally {
    state.busy = false;
    render();
  }
}

async function removeNode(node) {
  if (state.busy) {
    return;
  }
  if (!window.confirm(`删除计算节点「${node.name}」？该节点上的远程模型会从模型选择器中移除。`)) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus(`正在删除节点「${node.name}」…`);
  try {
    const result = await postJson("/api/nodes/delete", { id: node.id });
    state.loaded = true;
    state.loadError = "";
    if (state.editingId === node.id) {
      nodesForm.reset();
    }
    if (state.pendingLink !== null && state.pendingLink.id === node.id) {
      state.pendingLink = null;
    }
    applyNodes(result);
    render();
    setStatus(`节点「${node.name}」已删除 · ${summaryText()}`);
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
  } catch (error) {
    setStatus(`删除失败：${error.message}`);
  } finally {
    state.busy = false;
    render();
  }
}

async function saveNodeGrants(node, checkboxes) {
  if (state.busy) {
    return;
  }
  state.busy = true;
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
    state.busy = false;
    render();
  }
}

function showLinkConfig(node) {
  const token = typeof node.token === "string" ? node.token : "";
  if (token === "") {
    setStatus("连接令牌缺失，请重新生成连接令牌");
    return;
  }
  state.pendingLink = {
    token,
    name: node.name,
    id: node.id,
    address: state.pendingLink?.id === node.id ? state.pendingLink.address : window.location.origin,
  };
  renderLinkToken(actions);
  sections.linkToken.scrollIntoView({ block: "nearest" });
}

async function rotateServiceToken() {
  if (state.busy) {
    return;
  }
  if (!window.confirm("重新生成节点服务令牌？所有使用旧令牌的直连协调端都会断开。")) {
    return;
  }
  state.busy = true;
  updateBusy();
  setStatus("正在重新生成节点服务令牌…");
  try {
    const result = await postJson("/api/nodes/service-token", {});
    if (typeof result.token === "string" && result.token !== "") {
      state.serviceToken = result.token;
    }
    state.serviceOwner = result.owner ?? state.serviceOwner;
    renderServiceToken(actions);
    setStatus("节点服务令牌已重新生成");
  } catch (error) {
    setStatus(`重新生成节点服务令牌失败：${error.message}`);
  } finally {
    state.busy = false;
    updateBusy();
  }
}

const actions = {
  switchToNode,
  startEdit: (node) => nodesForm.startEdit(node),
  refreshOne,
  showLinkConfig,
  rotateLinkToken,
  removeNode,
  saveNodeGrants,
  rotateServiceToken,
  copy,
};

export function startNodes() {
  nodesForm.build({
    onSave: saveNode,
    onTest: testConnection,
    onCancel: () => {
      nodesForm.reset();
      render();
      setStatus("已取消编辑");
    },
  });
  nodesForm.reset();
  render();
  refreshButton.addEventListener("click", () => {
    void refreshAll();
  });
  registerSettingsSection("nodes", load);
}
