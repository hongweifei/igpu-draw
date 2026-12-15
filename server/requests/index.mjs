// 下载申请：成员提交模型与 LoRA 下载需求，管理员审批后进入统一下载队列。
//
// 申请只保存下载参数与展示信息，不保存 Civitai 密钥；审批执行时由服务端按
// 相同参数启动下载任务。成员可以查看自己的申请并取消待审批申请。

import { randomUUID } from "node:crypto";
import { db, transaction } from "../core/database.mjs";
import { currentScope, scopeKey } from "../core/scopes.mjs";
import { cleanText } from "../core/util.mjs";
import { comfyuiDownloadTarget, installComfyuiModel } from "../models/comfyui-models.mjs";
import { installKnownModel } from "../models/install.mjs";
import { installOpenvinoModel } from "../models/openvino-install.mjs";
import { rootById } from "../models/roots.mjs";
import { installRyzenAiModel } from "../models/ryzenai.mjs";
import { MODEL_CATEGORIES, startModelDownload } from "../models/site.mjs";
import { startDownload } from "../loras/site.mjs";
import { downloadLoras } from "../loras/vigenflow-downloads.mjs";

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "RequestError";
    this.status = status;
  }
}

const MAX_APPLICATIONS = 200;

function payloadObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RequestError("下载参数不合法");
  }
  return value;
}

function numericId(value, label) {
  const id = typeof value === "number" ? String(value) : cleanText(value, 40);
  if (!/^\d+$/.test(id)) {
    throw new RequestError(`${label}不合法`);
  }
  return id;
}

function normalizeModelSite(raw) {
  const payload = payloadObject(raw);
  const versionId = numericId(payload.versionId, "模型版本");
  const fileName = cleanText(payload.fileName, 300);
  const root = cleanText(payload.root, 80) || "comfyui";
  const category = cleanText(payload.category, 80) || "checkpoints";
  if (!MODEL_CATEGORIES.has(category)) {
    throw new RequestError("模型类别不合法");
  }
  try {
    rootById(root);
  } catch (error) {
    throw new RequestError(error.message);
  }
  const modelName = cleanText(payload.modelName, 200);
  const baseModel = cleanText(payload.baseModel, 80);
  return {
    title: modelName || fileName || `Civitai 模型 ${versionId}`,
    detail: `Civitai 模型 · ${root}/${category}${fileName === "" ? "" : ` · ${fileName}`}`,
    data: {
      versionId,
      fileName,
      root,
      category,
      modelName,
      baseModel,
      allowMirror: payload.allowMirror === true,
    },
  };
}

function normalizeLoraSite(raw) {
  const payload = payloadObject(raw);
  const versionId = numericId(payload.versionId, "LoRA 版本");
  const fileName = cleanText(payload.fileName, 300);
  const channel = payload.channel === "npu" ? "npu" : "";
  const model = cleanText(payload.model, 120);
  if (channel === "npu" && model === "") {
    throw new RequestError("VigenFlow 下载需要指定模型");
  }
  return {
    title: fileName || `Civitai LoRA ${versionId}`,
    detail: `Civitai LoRA${fileName === "" ? "" : ` · ${fileName}`}${model === "" ? "" : ` · ${model}`}`,
    data: {
      versionId,
      fileName,
      channel,
      model,
      allowMirror: payload.allowMirror === true,
    },
  };
}

function normalizeVigenflowLora(raw) {
  const payload = payloadObject(raw);
  const model = cleanText(payload.model, 120);
  const file = cleanText(payload.file, 300);
  if (model === "") {
    throw new RequestError("缺少 VigenFlow 模型标识");
  }
  return {
    title: `VigenFlow LoRA · ${file === "" ? model : file}`,
    detail: `模型 ${model}${file === "" ? "" : ` · 文件 ${file}`}`,
    data: { model, file },
  };
}

function normalizeModelInstall(raw) {
  const payload = payloadObject(raw);
  const id = cleanText(payload.id, 120);
  const root = cleanText(payload.root, 80) || "workbench";
  const label = cleanText(payload.label, 200);
  if (id === "") {
    throw new RequestError("缺少模型来源");
  }
  try {
    rootById(root);
  } catch (error) {
    throw new RequestError(error.message);
  }
  return {
    title: label === "" ? `模型下载 · ${id}` : label,
    detail: `模型来源 ${id} · ${root}`,
    data: { id, root },
  };
}

function normalizeOpenvino(raw) {
  const payload = payloadObject(raw);
  const id = cleanText(payload.id, 120);
  if (id === "") {
    throw new RequestError("缺少 OpenVINO 模型标识");
  }
  return {
    title: `OpenVINO 模型 · ${cleanText(payload.label, 200) || id}`,
    detail: "OpenVINO 官方模型下载或转换",
    data: { id },
  };
}

function normalizeComfyui(raw) {
  const payload = payloadObject(raw);
  const id = cleanText(payload.id, 80);
  const packageId = cleanText(payload.packageId, 80);
  const target = comfyuiDownloadTarget({ id, packageId });
  if (target === null) {
    throw new RequestError("未知的 ComfyUI 模型");
  }
  return {
    title: target.title,
    detail: target.detail,
    data: target.kind === "package" ? { packageId: target.id } : { id: target.id },
  };
}

function normalizeRyzenai(raw) {
  const payload = payloadObject(raw);
  const id = cleanText(payload.id, 120);
  if (id === "") {
    throw new RequestError("缺少 Ryzen AI 模型标识");
  }
  return {
    title: `Ryzen AI 模型 · ${cleanText(payload.label, 200) || id}`,
    detail: "Ryzen AI 官方权重下载",
    data: { id },
  };
}

const ACTIONS = {
  "model-site": { kind: "model", normalize: normalizeModelSite },
  "model-install": { kind: "model", normalize: normalizeModelInstall },
  openvino: { kind: "model", normalize: normalizeOpenvino },
  ryzenai: { kind: "model", normalize: normalizeRyzenai },
  comfyui: { kind: "model", normalize: normalizeComfyui },
  "lora-site": { kind: "lora", normalize: normalizeLoraSite },
  "lora-vigenflow": { kind: "lora", normalize: normalizeVigenflowLora },
};

function rowById(id) {
  const row = db().prepare(`
    SELECT r.*, u.name AS user_name
    FROM download_requests r JOIN users u ON u.id = r.scope_id
    WHERE r.id = ?
  `).get(String(id ?? ""));
  if (row === undefined) {
    throw new RequestError("下载申请不存在", 404);
  }
  return row;
}

function requestView(row) {
  return {
    id: row.id,
    userId: row.scope_id,
    userName: row.user_name,
    kind: row.kind,
    action: row.action,
    title: row.title,
    detail: row.detail,
    status: row.status,
    note: row.note,
    taskId: row.task_id,
    error: row.error,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by,
  };
}

function ownPending(id) {
  const row = rowById(id);
  if (row.scope_id !== scopeKey(currentScope())) {
    throw new RequestError("下载申请不存在", 404);
  }
  if (row.status !== "pending") {
    throw new RequestError("只能取消待审批的申请", 409);
  }
  return row;
}

export function listRequests({ all = false } = {}) {
  const rows = all
    ? db().prepare(`
        SELECT r.*, u.name AS user_name
        FROM download_requests r JOIN users u ON u.id = r.scope_id
        ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT ?
      `).all(MAX_APPLICATIONS)
    : db().prepare(`
        SELECT r.*, u.name AS user_name
        FROM download_requests r JOIN users u ON u.id = r.scope_id
        WHERE r.scope_id = ?
        ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC
        LIMIT ?
      `).all(scopeKey(currentScope()), MAX_APPLICATIONS);
  return rows.map(requestView);
}

export function submitRequest(input = {}) {
  const action = cleanText(input.action, 40);
  const definition = ACTIONS[action];
  if (definition === undefined) {
    throw new RequestError("不支持的下载申请");
  }
  if (input.kind !== undefined && input.kind !== definition.kind) {
    throw new RequestError("下载申请的类别与动作不一致");
  }
  const normalized = definition.normalize(input.payload);
  const owner = scopeKey(currentScope());
  const payload = JSON.stringify(normalized.data);
  const existing = db().prepare(`
    SELECT id, scope_id FROM download_requests
    WHERE action = ? AND payload = ? AND status = 'pending'
  `).get(action, payload);
  if (existing !== undefined) {
    const message = existing.scope_id === owner
      ? "你已经提交过相同的下载申请，等待管理员审批"
      : "已经有人提交了相同的下载申请，等待管理员审批";
    throw new RequestError(message, 409);
  }
  const id = randomUUID();
  db().prepare(`
    INSERT INTO download_requests
      (id, scope_id, kind, action, title, detail, payload, status, note, task_id, error, created_at, decided_at, decided_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', NULL, NULL, ?, NULL, NULL)
  `).run(
    id,
    owner,
    definition.kind,
    action,
    normalized.title,
    normalized.detail,
    payload,
    Date.now(),
  );
  return requestView(rowById(id));
}

export function cancelRequest(id) {
  const row = ownPending(id);
  db().prepare(`
    UPDATE download_requests SET status = 'cancelled', decided_at = ?
    WHERE id = ? AND status = 'pending'
  `).run(Date.now(), row.id);
  return requestView(rowById(row.id));
}

export function rejectRequest(actorId, id, note = "") {
  const row = rowById(id);
  if (row.status !== "pending") {
    throw new RequestError("只能拒绝待审批的申请", 409);
  }
  db().prepare(`
    UPDATE download_requests SET status = 'rejected', note = ?, decided_at = ?, decided_by = ?
    WHERE id = ? AND status = 'pending'
  `).run(cleanText(note, 500), Date.now(), actorId, row.id);
  return requestView(rowById(row.id));
}

async function execute(row) {
  const payload = JSON.parse(row.payload);
  if (row.action === "model-site") {
    const state = startModelDownload(payload);
    return { taskId: state.taskId ?? null };
  }
  if (row.action === "lora-site") {
    const state = startDownload(payload.versionId, "", {
      allowMirror: payload.allowMirror === true,
      channel: payload.channel,
      model: payload.model,
      fileName: payload.fileName,
    });
    return { taskId: state.taskId ?? null };
  }
  if (row.action === "lora-vigenflow") {
    const tasks = await downloadLoras(payload.model, payload.file);
    return { taskId: tasks.map((task) => task.id).filter((id) => typeof id === "string").join(",") || null };
  }
  if (row.action === "model-install") {
    const task = installKnownModel(payload.id, payload.root);
    return { taskId: task.id ?? null };
  }
  if (row.action === "openvino") {
    const task = installOpenvinoModel(payload.id);
    return { taskId: task.id ?? null };
  }
  if (row.action === "ryzenai") {
    const state = installRyzenAiModel(payload.id, false);
    return { taskId: state.id ?? null };
  }
  if (row.action === "comfyui") {
    const result = installComfyuiModel(payload);
    return {
      taskId: result.tasks
        .map((task) => task.id)
        .filter((id) => typeof id === "string")
        .join(",") || null,
    };
  }
  throw new RequestError("下载申请动作不受支持");
}

export async function approveRequest(actorId, id) {
  const row = rowById(id);
  const claimed = db().prepare(`
    UPDATE download_requests SET status = 'approved', decided_at = ?, decided_by = ?
    WHERE id = ? AND status = 'pending'
  `).run(Date.now(), actorId, row.id).changes;
  if (claimed !== 1) {
    throw new RequestError("该申请已经处理", 409);
  }
  try {
    const result = await execute(row);
    transaction((database) => {
      database.prepare(
        "UPDATE download_requests SET task_id = ?, error = NULL WHERE id = ?",
      ).run(result.taskId, row.id);
    });
  } catch (error) {
    db().prepare(`
      UPDATE download_requests SET status = 'failed', error = ?
      WHERE id = ?
    `).run(cleanText(error.message, 500), row.id);
  }
  return requestView(rowById(row.id));
}
