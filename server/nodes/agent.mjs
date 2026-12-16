// 节点代理服务：直连 HTTP 接口与链路客户端共用同一套请求执行逻辑。
//
// 调用方负责设置账号范围；除作业（persist:false）与 LoRA 查询外，这里还
// 执行节点白名单 API 代理（含 import-upload 分块上传会话）与资源监控。
// 路径、查询参数与请求体保持节点 HTTP 接口的语义。

import { randomUUID } from "node:crypto";
import { PassThrough, Readable, Writable } from "node:stream";
import { HttpError } from "../core/http.mjs";
import { db } from "../core/database.mjs";
import { collectMetrics } from "../core/metrics.mjs";
import { currentScope } from "../core/scopes.mjs";
import { cancelJob, jobView } from "../generation/jobs.mjs";
import { submit } from "../generation/index.mjs";
import { channelLoras } from "../loras/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { forwardingNodeInfo, nodeProvider } from "./providers.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";
import { isNodeProxyPath } from "./proxy-policy.mjs";
import { activeNodeId } from "./active.mjs";
import { fetchNodeMetrics } from "./client.mjs";
import { requireEnabledNode } from "./registry.mjs";

const UPLOAD_SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const uploadSessions = new Map();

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

function proxyHeaders(value) {
  const headers = {};
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return headers;
  }
  for (const [name, raw] of Object.entries(value)) {
    if (raw === undefined || raw === null) {
      continue;
    }
    headers[String(name).toLowerCase()] = Array.isArray(raw)
      ? raw.map(String).join(", ")
      : String(raw);
  }
  return headers;
}

class SyntheticResponse extends Writable {
  constructor() {
    super();
    this.statusCode = 200;
    this.statusMessage = "";
    this.headersSent = false;
    this._headers = new Map();
    this._chunks = [];
    this._body = Buffer.alloc(0);
    this._done = new Promise((resolve) => {
      this._resolveDone = resolve;
    });
    this.once("finish", () => this._resolveDone());
    this.once("close", () => this._resolveDone());
    this.once("error", () => this._resolveDone());
  }

  writeHead(statusCode, statusMessage, headers) {
    this.statusCode = Number(statusCode) || 200;
    let message = statusMessage;
    let entries = headers;
    if (message !== null && typeof message === "object") {
      entries = message;
      message = "";
    }
    if (typeof message === "string") {
      this.statusMessage = message;
    }
    if (entries !== undefined && entries !== null) {
      if (Array.isArray(entries)) {
        for (let index = 0; index + 1 < entries.length; index += 2) {
          this.setHeader(entries[index], entries[index + 1]);
        }
      } else if (typeof entries === "object") {
        for (const [name, value] of Object.entries(entries)) {
          this.setHeader(name, value);
        }
      }
    }
    this.headersSent = true;
    return this;
  }

  setHeader(name, value) {
    this._headers.set(String(name).toLowerCase(), value);
    return this;
  }

  getHeader(name) {
    return this._headers.get(String(name).toLowerCase());
  }

  getHeaders() {
    return Object.fromEntries(this._headers);
  }

  hasHeader(name) {
    return this._headers.has(String(name).toLowerCase());
  }

  removeHeader(name) {
    this._headers.delete(String(name).toLowerCase());
  }

  _write(chunk, encoding, callback) {
    this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    callback();
  }

  _final(callback) {
    this._body = Buffer.concat(this._chunks);
    callback();
  }

  async captured() {
    await this._done;
    const headers = {};
    for (const [name, value] of this._headers.entries()) {
      headers[name] = Array.isArray(value) ? value.map(String) : String(value);
    }
    return {
      status: this.statusCode,
      headers,
      bodyBase64: this._body.toString("base64"),
    };
  }
}

function proxyTarget(methodValue, pathValue, queryValue, { upload = false } = {}) {
  const method = typeof methodValue === "string" ? methodValue.toUpperCase() : "";
  const pathname = typeof pathValue === "string" ? pathValue : "";
  if (method === "" || !isNodeProxyPath(pathname)) {
    throw new HttpError(400, "节点代理路径不在允许列表内");
  }
  if (upload && (method !== "POST" || !pathname.endsWith("/import-upload"))) {
    throw new HttpError(400, "上传代理路径不在允许列表内");
  }
  let query = typeof queryValue === "string" ? queryValue : "";
  if (query !== "" && !query.startsWith("?")) {
    query = `?${query}`;
  }
  const url = new URL(`${pathname}${query}`, "http://localhost");
  if (url.pathname !== pathname || !isNodeProxyPath(url.pathname)) {
    throw new HttpError(400, "节点代理路径不在允许列表内");
  }
  return { method, url };
}

function decorateSyntheticRequest(stream, method, url, headers) {
  stream.method = method;
  stream.url = `${url.pathname}${url.search}`;
  stream.headers = headers;
  stream.httpVersion = "1.1";
  stream.httpVersionMajor = 1;
  stream.httpVersionMinor = 1;
  stream.socket = { remoteAddress: "127.0.0.1" };
  return stream;
}

async function runProxyHandler(request, response, url, identity, proxyDepth = 0) {
  try {
    const { handleApi } = await import("../api/index.mjs");
    const handled = await handleApi(request, response, url, {
      identity,
      skipNodeProxy: false,
      proxyDepth: clampForwardDepth(proxyDepth, 0),
    });
    if (!handled && !response.headersSent) {
      response.writeHead(404, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ error: "未知接口" }));
    }
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
    } else {
      response.writeHead(error.status ?? 500, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ error: error.message }));
    }
  }
  return response.captured();
}

async function executeProxyRequest(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "节点代理请求格式不正确");
  }
  const { method, url } = proxyTarget(body.method, body.path, body.query);
  const buffer = typeof body.bodyBase64 === "string" && body.bodyBase64 !== ""
    ? Buffer.from(body.bodyBase64, "base64")
    : Buffer.alloc(0);
  const headers = proxyHeaders(body.headers);
  headers["content-length"] = String(buffer.length);
  const request = decorateSyntheticRequest(
    Readable.from(buffer.length > 0 ? [buffer] : []),
    method,
    url,
    headers,
  );
  const response = new SyntheticResponse();
  const proxyDepth = clampForwardDepth(body.proxyDepth, 0);
  return runProxyHandler(request, response, url, currentIdentity(), proxyDepth);
}

function earlyUploadError(session) {
  const result = session.result ?? null;
  const status = Number(result?.status) || 500;
  let message = "上传已被节点提前结束";
  try {
    const payload = JSON.parse(Buffer.from(result?.bodyBase64 ?? "", "base64").toString("utf8"));
    if (typeof payload?.error === "string" && payload.error !== "") {
      message = payload.error;
    }
  } catch {
    // 保留默认错误信息。
  }
  return new HttpError(status >= 400 ? status : 409, message);
}

function abortUploadSession(session, reason) {
  uploadSessions.delete(session.id);
  clearTimeout(session.timer);
  session.stream?.destroy(new Error(reason));
}

function cleanupUploadSession(session) {
  uploadSessions.delete(session.id);
  clearTimeout(session.timer);
  if (!session.stream.destroyed) {
    session.stream.destroy();
  }
  if (!session.response.destroyed) {
    session.response.destroy();
  }
}

function scheduleUploadTimeout(session) {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (!uploadSessions.has(session.id)) {
      return;
    }
    abortUploadSession(session, "上传会话超时");
  }, UPLOAD_SESSION_TIMEOUT_MS);
  session.timer.unref?.();
}

function requireUploadSession(body) {
  const id = typeof body.id === "string" ? body.id : "";
  if (id === "") {
    throw new HttpError(400, "缺少上传会话标识");
  }
  const session = uploadSessions.get(id);
  if (session === undefined) {
    throw new HttpError(404, "上传会话不存在或已过期");
  }
  if (session.userId !== currentScope().userId) {
    throw new HttpError(403, "上传会话不属于当前账号");
  }
  return session;
}

function writeUploadChunk(stream, buffer) {
  if (stream.destroyed || stream.writableEnded) {
    return Promise.reject(new HttpError(410, "上传流已结束"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      stream.removeListener("drain", onDrain);
      stream.removeListener("error", onError);
      stream.removeListener("close", onClose);
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };
    const onDrain = () => finish();
    const onError = (error) => finish(error);
    const onClose = () => finish(new HttpError(499, "上传已中止"));
    stream.once("error", onError);
    stream.once("close", onClose);
    let writable;
    try {
      writable = stream.write(buffer);
    } catch (error) {
      finish(error);
      return;
    }
    if (writable) {
      finish();
    } else {
      stream.once("drain", onDrain);
    }
  });
}

async function startUploadProxy(body) {
  const { method, url } = proxyTarget(body.method, body.path, body.query, { upload: true });
  const headers = proxyHeaders(body.headers);
  const request = decorateSyntheticRequest(new PassThrough(), method, url, headers);
  const response = new SyntheticResponse();
  const identity = currentIdentity();
  const proxyDepth = clampForwardDepth(body.proxyDepth, 0);
  const uploadId = randomUUID();
  const session = {
    id: uploadId,
    userId: currentScope().userId,
    stream: request,
    response,
    url,
    done: false,
    finishing: false,
    result: null,
    timer: null,
    completion: null,
  };
  uploadSessions.set(uploadId, session);
  scheduleUploadTimeout(session);
  session.completion = runProxyHandler(request, response, url, identity, proxyDepth)
    .then((result) => {
      session.done = true;
      session.result = result;
      if (!session.finishing && !request.writableEnded && !request.destroyed) {
        request.destroy();
      }
      return result;
    })
    .catch((error) => {
      const result = {
        status: Number(error.status) || 500,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
        bodyBase64: Buffer.from(JSON.stringify({ error: error.message })).toString("base64"),
      };
      session.done = true;
      session.result = result;
      if (!request.destroyed) {
        request.destroy();
      }
      return result;
    });
  return { uploadId };
}

async function chunkUploadProxy(body) {
  const session = requireUploadSession(body);
  if (session.done) {
    throw earlyUploadError(session);
  }
  if (typeof body.dataBase64 !== "string") {
    throw new HttpError(400, "上传分块需要 dataBase64");
  }
  const buffer = Buffer.from(body.dataBase64, "base64");
  if (buffer.length > MAX_UPLOAD_CHUNK_BYTES) {
    throw new HttpError(413, "上传分块过大");
  }
  scheduleUploadTimeout(session);
  await writeUploadChunk(session.stream, buffer);
  return { ok: true };
}

async function finishUploadProxy(body) {
  const session = requireUploadSession(body);
  if (session.finishing) {
    throw new HttpError(409, "上传正在结束");
  }
  session.finishing = true;
  if (!session.stream.writableEnded && !session.stream.destroyed) {
    session.stream.end();
  }
  try {
    return await session.completion;
  } finally {
    cleanupUploadSession(session);
  }
}

async function abortUploadProxy(body) {
  const id = typeof body.id === "string" ? body.id : "";
  if (id === "") {
    throw new HttpError(400, "缺少上传会话标识");
  }
  const session = uploadSessions.get(id);
  if (session === undefined) {
    return { ok: true };
  }
  if (session.userId !== currentScope().userId) {
    throw new HttpError(403, "上传会话不属于当前账号");
  }
  abortUploadSession(session, "上传已中止");
  return { ok: true };
}

async function handleProxyRpc(body) {
  if (body !== null && typeof body === "object" && !Array.isArray(body) && typeof body.upload === "string") {
    if (body.upload === "start") return startUploadProxy(body);
    if (body.upload === "chunk") return chunkUploadProxy(body);
    if (body.upload === "finish") return finishUploadProxy(body);
    if (body.upload === "abort") return abortUploadProxy(body);
    throw new HttpError(400, "未知的上传操作");
  }
  return executeProxyRequest(body);
}

process.once("exit", () => {
  for (const session of uploadSessions.values()) {
    clearTimeout(session.timer);
    session.stream?.destroy();
    session.response?.destroy();
  }
  uploadSessions.clear();
});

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
