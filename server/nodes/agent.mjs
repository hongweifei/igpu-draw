// 节点代理服务：直连 HTTP 接口与链路客户端共用同一套请求执行逻辑。
//
// 调用方负责设置账号范围；除作业（persist:false）与 LoRA 查询外，这里还
// 执行节点白名单 API 代理（含 import-upload 分块上传会话）与资源监控。
// 路径、查询参数与请求体保持节点 HTTP 接口的语义。

import { HttpError } from "../core/http.mjs";
import { db } from "../core/database.mjs";
import { collectMetrics } from "../core/metrics.mjs";
import { currentScope } from "../core/scopes.mjs";
import { cancelJob, jobView } from "../generation/jobs.mjs";
import { submit } from "../generation/index.mjs";
import { channelLoras } from "../loras/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { forwardingNodeInfo } from "./node-info.mjs";
import { nodeProvider } from "./providers.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";
import { activeNodeId } from "./active.mjs";
import { fetchNodeMetrics } from "./client.mjs";
import { requireEnabledNode } from "./registry.mjs";
import { executeProxyRequest } from "./proxy-runtime.mjs";
import { abortUploadProxy, chunkUploadProxy, finishUploadProxy, startUploadProxy } from "./proxy-upload.mjs";

function runnablePreset(id) {
  if (typeof id !== "string" || id.trim() === "") {
    throw new HttpError(400, "缺少模型标识");
  }
  let preset;
  try {
    preset = findPreset(id.trim());
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  if (preset.channel === "online") {
    throw new HttpError(400, "节点不能运行在线模型");
  }
  if ((Number.isInteger(preset.forwardDepth) ? preset.forwardDepth : 0) > MAX_NODE_FORWARD_DEPTH) {
    throw new HttpError(400, "模型转发层级超出限制");
  }
  const active = activeNodeId();
  if (active !== "local" && (preset.nodeId ?? "local") !== active) {
    throw new HttpError(400, "当前节点不是该模型所在节点，请先切换节点");
  }
  return preset;
}

function currentIdentity() {
  const scope = currentScope();
  const row = db().prepare(
    "SELECT id, name, role, disabled FROM users WHERE id = ?",
  ).get(scope.userId);
  if (row === undefined || row.disabled !== 0) {
    throw new HttpError(401, "节点账号不可用");
  }
  return {
    scope,
    user: { id: row.id, name: row.name, role: row.role },
  };
}

async function handleProxyRpc(body) {
  if (body !== null && typeof body === "object" && !Array.isArray(body) && typeof body.upload === "string") {
    if (body.upload === "start") {
      return startUploadProxy(body, currentIdentity);
    }
    const ownerId = currentScope().userId;
    if (body.upload === "chunk") return chunkUploadProxy(body, ownerId);
    if (body.upload === "finish") return finishUploadProxy(body, ownerId);
    if (body.upload === "abort") return abortUploadProxy(body, ownerId);
    throw new HttpError(400, "未知的上传操作");
  }
  return executeProxyRequest(body, currentIdentity);
}
export async function nodeAgentRequest(method, pathname, searchParams = new URLSearchParams(), body = null) {
  if (method === "GET" && pathname === "/api/node/metrics") {
    const active = activeNodeId();
    if (active === "local") {
      return collectMetrics();
    }
    const depth = clampForwardDepth(searchParams.get("depth"));
    if (depth <= 0) {
      throw new HttpError(508, "节点转发层级超出限制");
    }
    return fetchNodeMetrics(requireEnabledNode(active), { depth: depth - 1 });
  }
  if (method === "POST" && pathname === "/api/node/proxy") {
    return handleProxyRpc(body);
  }
  if (method === "GET" && pathname === "/api/node/info") {
    return forwardingNodeInfo({
      refreshDepth: clampForwardDepth(searchParams.get("refreshDepth")),
    });
  }
  if (method === "POST" && pathname === "/api/node/jobs") {
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "请求参数格式不正确");
    }
    const preset = runnablePreset(body.preset);
    const options = body.options;
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new HttpError(400, "options 需要是对象");
    }
    try {
      return submit(preset, options, { persist: false });
    } catch (error) {
      throw new HttpError(error.status ?? 400, error.message);
    }
  }
  const jobMatch = /^\/api\/node\/jobs\/([^/]+)$/.exec(pathname);
  if (method === "GET" && jobMatch !== null) {
    try {
      return jobView(jobMatch[1], searchParams.get("preview"));
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }
  const cancelMatch = /^\/api\/node\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === "POST" && cancelMatch !== null) {
    try {
      return await cancelJob(cancelMatch[1]);
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }
  if (method === "POST" && pathname === "/api/node/loras") {
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "LoRA 查询格式不正确");
    }
    const query = body.query !== undefined ? body.query : null;
    const options = body.options !== null && typeof body.options === "object" && !Array.isArray(body.options)
      ? body.options
      : query !== null && typeof query.options === "object" && query.options !== null && !Array.isArray(query.options)
        ? query.options
        : {};
    if (typeof body.preset === "string" && body.preset !== "") {
      const preset = runnablePreset(body.preset);
      return nodeProvider(preset.nodeId).loras(preset, options, { model: options.model ?? "" });
    }
    if (query === null || typeof query !== "object" || Array.isArray(query)) {
      throw new HttpError(400, "LoRA 查询格式不正确");
    }
    return channelLoras(
      typeof query.channel === "string" ? query.channel : "",
      typeof query.model === "string" ? query.model : "",
      options,
    );
  }
  throw new HttpError(404, "未知节点接口");
}
