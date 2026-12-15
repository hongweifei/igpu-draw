// 计算节点客户端：直连节点走 HTTP，链路节点走协调者内的请求代理。
//
// 节点接口使用网关密钥（直连）或链路令牌（节点轮询）鉴权，错误响应保持
// { error } 结构；节点信息、作业、LoRA、通用 API 代理与监控都按节点传输
// 透明选择实际通道，失败统一转换成本地可读错误并携带状态码。

import { enqueueLinkRequest } from "./link-broker.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";

export class NodeClientError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "NodeClientError";
    this.status = status;
  }
}

function nodeName(node) {
  if (typeof node?.name === "string" && node.name !== "") {
    return node.name;
  }
  return node?.baseUrl ?? "计算节点";
}

function errorMessage(payload, text) {
  if (typeof payload?.error === "string" && payload.error !== "") {
    return payload.error;
  }
  if (typeof payload?.error?.message === "string" && payload.error.message !== "") {
    return payload.error.message;
  }
  return String(text ?? "").trim().slice(0, 200);
}

async function requestJson(node, pathname, { method = "GET", body, timeoutMs, signal, extraHeaders = {} } = {}) {
  if (signal?.aborted) {
    throw new NodeClientError("请求已取消", 499);
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const headers = {
    authorization: `Bearer ${node.token ?? ""}`,
    accept: "application/json",
    ...extraHeaders,
  };
  if (method === "POST") {
    headers["content-type"] = "application/json";
  }
  let response;
  let text = "";
  try {
    try {
      response = await fetch(`${node.baseUrl}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new NodeClientError("请求已取消", 499);
      }
      if (timedOut) {
        throw new NodeClientError(`计算节点 ${nodeName(node)} 响应超时（${Math.round(timeoutMs / 1000)} 秒）`, 504);
      }
      const detail = error?.cause?.message ?? error?.message ?? String(error);
      throw new NodeClientError(`无法连接计算节点 ${nodeName(node)}：${detail}`, 502);
    }
    try {
      text = await response.text();
    } catch (error) {
      if (timedOut) {
        throw new NodeClientError(`计算节点 ${nodeName(node)} 响应超时（${Math.round(timeoutMs / 1000)} 秒）`, 504);
      }
      throw new NodeClientError(`读取计算节点 ${nodeName(node)} 响应失败：${error?.message ?? String(error)}`, 502);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
  let payload = null;
  if (text !== "") {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const detail = errorMessage(payload, text);
    throw new NodeClientError(
      `计算节点 ${nodeName(node)} 返回错误（${response.status}）${detail === "" ? "" : `：${detail}`}`,
      response.status,
    );
  }
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 返回了无效的 JSON`, 502);
  }
  return payload;
}

async function requestViaLink(node, pathname, { method = "GET", body, timeoutMs = 15000, signal } = {}) {
  if (signal?.aborted) {
    throw new NodeClientError("请求已取消", 499);
  }
  let reply;
  try {
    reply = await enqueueLinkRequest(node.id, { method, path: pathname, body }, { timeoutMs, signal });
  } catch (error) {
    if (signal?.aborted) {
      throw new NodeClientError("请求已取消", 499);
    }
    const status = Number(error.status) || 502;
    throw new NodeClientError(`计算节点 ${nodeName(node)} 链路请求失败：${error.message}`, status);
  }
  const status = Number(reply.status) || 200;
  const payload = reply.body ?? null;
  if (reply.error !== "") {
    throw new NodeClientError(
      `计算节点 ${nodeName(node)} 返回错误（${status}）：${reply.error}`,
      status,
    );
  }
  if (status < 200 || status >= 300) {
    const detail = errorMessage(payload, "");
    throw new NodeClientError(
      `计算节点 ${nodeName(node)} 返回错误（${status}）${detail === "" ? "" : `：${detail}`}`,
      status,
    );
  }
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 返回了无效的 JSON`, 502);
  }
  return payload;
}

async function requestNode(node, pathname, options = {}) {
  if (node?.transport === "link") {
    return requestViaLink(node, pathname, options);
  }
  return requestJson(node, pathname, options);
}

// 读取节点信息：节点标识、硬件与可用本地预设。
export async function fetchNodeInfo(node, { timeoutMs = 5000, signal, refreshDepth = MAX_NODE_FORWARD_DEPTH } = {}) {
  const depth = clampForwardDepth(refreshDepth);
  const info = await requestNode(node, `/api/node/info?refreshDepth=${depth}`, { timeoutMs, signal });
  if (
    info.node === null
    || typeof info.node !== "object"
    || !Array.isArray(info.presets)
  ) {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 的节点信息格式不正确`, 502);
  }
  return info;
}

// 提交远程生成作业，返回远程作业标识。
export async function submitNodeJob(node, preset, options, { signal } = {}) {
  const payload = await requestNode(node, "/api/node/jobs", {
    method: "POST",
    body: { preset, options },
    timeoutMs: 30000,
    signal,
  });
  if (typeof payload.jobId !== "string" || payload.jobId === "") {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 没有返回作业标识`, 502);
  }
  return payload.jobId;
}

// 查询远程作业；previewVersion 为空时请求完整预览，否则只取新版本。
export async function fetchNodeJob(node, jobId, previewVersion = null, { signal } = {}) {
  const query = previewVersion === null || previewVersion === undefined || previewVersion === ""
    ? ""
    : `?preview=${encodeURIComponent(String(previewVersion))}`;
  return requestNode(node, `/api/node/jobs/${encodeURIComponent(jobId)}${query}`, {
    timeoutMs: 15000,
    signal,
  });
}

// 取消远程作业。
export async function cancelNodeJob(node, jobId, { signal } = {}) {
  return requestNode(node, `/api/node/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
    timeoutMs: 10000,
    signal,
  });
}

// 代理查询节点的 LoRA 清单，分页与筛选参数原样转发。
export async function fetchNodeLoras(node, preset, options = {}, { signal } = {}) {
  const query = new URLSearchParams({
    preset,
    offset: String(options.offset ?? "0"),
    limit: String(options.limit ?? "100"),
    q: String(options.q ?? ""),
  });
  if (Array.isArray(options.selected)) {
    for (const item of options.selected) {
      if (typeof item === "string" && item !== "") {
        query.append("selected", item);
      }
    }
  }
  if (typeof options.model === "string" && options.model.trim() !== "") {
    query.set("model", options.model.trim());
  }
  if (options.refresh === true || options.refresh === "1") {
    query.set("refresh", "1");
  }
  return requestNode(node, `/api/node/loras?${query.toString()}`, {
    timeoutMs: 20000,
    signal,
  });
}

function normalizeProxyResponse(node, result) {
  if (
    result === null
    || typeof result !== "object"
    || Array.isArray(result)
    || typeof result.status !== "number"
    || typeof result.bodyBase64 !== "string"
  ) {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 代理响应格式不正确`, 502);
  }
  const headers = result.headers !== null
    && typeof result.headers === "object"
    && !Array.isArray(result.headers)
    ? result.headers
    : {};
  return { status: result.status, headers, bodyBase64: result.bodyBase64 };
}

function proxyPayloadWithDepth(payload, proxyDepth) {
  if (proxyDepth === undefined || proxyDepth === null) {
    return payload;
  }
  return { ...payload, proxyDepth };
}

// 节点通用 RPC：由节点在本机执行白名单 API 并返回原始响应。
export async function requestNodeProxy(node, payload, { signal, proxyDepth } = {}) {
  const result = await requestNode(node, "/api/node/proxy", {
    method: "POST",
    body: proxyPayloadWithDepth(payload, proxyDepth),
    timeoutMs: 120000,
    signal,
  });
  return normalizeProxyResponse(node, result);
}

// 分块上传代理会话：start -> chunk* -> finish / abort。
export async function startNodeUploadProxy(node, payload, { signal, proxyDepth } = {}) {
  const result = await requestNode(node, "/api/node/proxy", {
    method: "POST",
    body: proxyPayloadWithDepth({ upload: "start", ...payload }, proxyDepth),
    timeoutMs: 30000,
    signal,
  });
  if (typeof result?.uploadId !== "string" || result.uploadId === "") {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 没有返回上传会话标识`, 502);
  }
  return result.uploadId;
}

export async function sendNodeUploadProxyChunk(node, uploadId, buffer, { signal } = {}) {
  const result = await requestNode(node, "/api/node/proxy", {
    method: "POST",
    body: {
      upload: "chunk",
      id: uploadId,
      dataBase64: Buffer.isBuffer(buffer) ? buffer.toString("base64") : Buffer.from(buffer).toString("base64"),
    },
    timeoutMs: 60000,
    signal,
  });
  if (result?.ok !== true) {
    throw new NodeClientError(`计算节点 ${nodeName(node)} 上传分块失败`, 502);
  }
  return result;
}

export async function finishNodeUploadProxy(node, uploadId, { signal } = {}) {
  const result = await requestNode(node, "/api/node/proxy", {
    method: "POST",
    body: { upload: "finish", id: uploadId },
    timeoutMs: 120000,
    signal,
  });
  return normalizeProxyResponse(node, result);
}

export async function abortNodeUploadProxy(node, uploadId, { signal } = {}) {
  const result = await requestNode(node, "/api/node/proxy", {
    method: "POST",
    body: { upload: "abort", id: uploadId },
    timeoutMs: 15000,
    signal,
  });
  return result;
}

// 读取节点资源监控数据；depth 控制经活动节点继续转发时的剩余层数。
// 顶层默认只允许首个远程节点之后继续转发 MAX_NODE_FORWARD_DEPTH - 1 层，
// 使整条指标链路最多经过 MAX_NODE_FORWARD_DEPTH 个远程节点。
export async function fetchNodeMetrics(node, { signal, timeoutMs = 15000, depth = MAX_NODE_FORWARD_DEPTH - 1 } = {}) {
  const remaining = clampForwardDepth(depth);
  return requestNode(node, `/api/node/metrics?depth=${remaining}`, { timeoutMs, signal });
}
