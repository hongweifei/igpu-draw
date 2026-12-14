// 下载申请：成员查看与取消自己的申请，管理员审批模型与 LoRA 下载。

import { listDownloadRequests } from "../core/requests.js";
import { postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { isAdmin } from "../core/session.js";
import { registerSettingsSection } from "../settings/index.js";

const body = document.getElementById("requestsBody");
const status = document.getElementById("requestsStatus");
let items = [];
let loading = false;

const STATUS_LABELS = {
  pending: { text: "待审批", className: "pending" },
  approved: { text: "已批准", className: "approved" },
  rejected: { text: "已拒绝", className: "rejected" },
  cancelled: { text: "已取消", className: "cancelled" },
  failed: { text: "执行失败", className: "failed" },
};

function setStatus(text, detail = "") {
  status.textContent = detail === "" ? text : `${text} · ${detail}`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN");
}

function buildCard(item) {
  const card = create("article", "request-card");
  const head = create("div", "request-card-head");
  const title = create("div", "request-title");
  title.append(create("strong", "", item.title));
  const statusView = STATUS_LABELS[item.status] ?? { text: item.status, className: "" };
  title.append(create("span", `request-state ${statusView.className}`, statusView.text));
  head.append(title);
  if (isAdmin()) {
    head.append(create("span", "request-user", item.userName));
  }
  card.append(head);
  card.append(create("p", "request-detail", item.detail));
  const meta = [
    item.createdAt === null ? "" : `提交于 ${formatDate(item.createdAt)}`,
    item.decidedAt === null || item.decidedAt === undefined ? "" : `处理于 ${formatDate(item.decidedAt)}`,
    item.taskId === null || item.taskId === undefined ? "" : "已进入下载队列",
  ].filter((value) => value !== "");
  card.append(create("p", "request-meta", meta.join(" · ")));
  if (item.note !== "") {
    card.append(create("p", "request-note", `审批说明：${item.note}`));
  }
  if (item.error !== null && item.error !== undefined && item.error !== "") {
    card.append(create("p", "request-note error", `执行错误：${item.error}`));
  }

  const actions = create("div", "request-actions");
  if (isAdmin() && item.status === "pending") {
    actions.append(makeButton("批准并下载", "primary small", () => {
      void approve(item, actions);
    }));
    actions.append(makeButton("拒绝", "ghost small danger-text", () => {
      void reject(item, actions);
    }));
  }
  if (!isAdmin() && item.status === "pending") {
    actions.append(makeButton("取消申请", "ghost small", () => {
      void cancel(item, actions);
    }));
  }
  if (actions.children.length > 0) {
    card.append(actions);
  }
  return card;
}

function disableActions(actions) {
  for (const button of actions.querySelectorAll("button")) {
    button.disabled = true;
  }
}

async function approve(item, actions) {
  disableActions(actions);
  setStatus("正在批准并启动下载", item.title);
  try {
    const result = await postJson("/api/download-requests/approve", { id: item.id });
    await refresh();
    setStatus(
      result.status === "failed" ? "下载启动失败" : "申请已批准",
      result.error ?? item.title,
    );
  } catch (error) {
    setStatus("批准失败", error.message);
    render();
  }
}

async function reject(item, actions) {
  const note = window.prompt(`拒绝下载申请「${item.title}」的原因（可留空）`, "");
  if (note === null) {
    return;
  }
  disableActions(actions);
  setStatus("正在拒绝申请", item.title);
  try {
    await postJson("/api/download-requests/reject", { id: item.id, note });
    await refresh();
    setStatus("申请已拒绝", item.title);
  } catch (error) {
    setStatus("拒绝失败", error.message);
    render();
  }
}

async function cancel(item, actions) {
  if (!window.confirm(`取消下载申请「${item.title}」？`)) {
    return;
  }
  disableActions(actions);
  setStatus("正在取消申请", item.title);
  try {
    await postJson("/api/download-requests/cancel", { id: item.id });
    await refresh();
    setStatus("申请已取消", item.title);
  } catch (error) {
    setStatus("取消失败", error.message);
    render();
  }
}

function render() {
  body.innerHTML = "";
  if (items.length === 0) {
    body.append(create(
      "p",
      "request-empty",
      isAdmin() ? "当前没有下载申请。" : "还没有提交过下载申请。在模型站点或 LoRA 站点选择文件后提交。",
    ));
    return;
  }
  const pending = items.filter((item) => item.status === "pending").length;
  const summary = create("p", "request-summary", `共 ${items.length} 条申请 · ${pending} 条待审批`);
  body.append(summary);
  for (const item of items) {
    body.append(buildCard(item));
  }
}

async function refresh() {
  if (loading) {
    return;
  }
  loading = true;
  setStatus("正在读取下载申请");
  try {
    const payload = await listDownloadRequests(isAdmin());
    items = Array.isArray(payload.items) ? payload.items : [];
    render();
    setStatus(`共 ${items.length} 条申请`);
  } catch (error) {
    setStatus("下载申请读取失败", error.message);
  } finally {
    loading = false;
  }
}

export function startRequests() {
  if (body === null || status === null) {
    return;
  }
  document.getElementById("requestsRefresh").addEventListener("click", () => void refresh());
  registerSettingsSection("requests", () => void refresh());
}
