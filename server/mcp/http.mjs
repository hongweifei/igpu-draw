// MCP Streamable HTTP：Bearer 网关令牌换取账号范围，JSON-RPC 请求走 POST。

import { randomUUID } from "node:crypto";
import { scopeFromGatewayKey } from "../gateway/keys.mjs";
import { readBodyBuffer } from "../core/http.mjs";
import { handleRpc } from "./server.mjs";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const sessions = new Map();

function cleanupSessions() {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

function jsonRpcError(message, code = -32000) {
  return { jsonrpc: "2.0", id: null, error: { code, message } };
}

function writeJson(response, status, payload, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  response.end(JSON.stringify(payload));
}

function unauthorized(response) {
  writeJson(response, 401, jsonRpcError("需要网关 Bearer 令牌", -32001), {
    "www-authenticate": "Bearer",
  });
}

function scopeForRequest(request) {
  const authorization = String(request.headers.authorization ?? "");
  if (!authorization.startsWith("Bearer ")) {
    return null;
  }
  return scopeFromGatewayKey(authorization.slice(7).trim());
}

function sessionId(request) {
  const value = request.headers["mcp-session-id"];
  return typeof value === "string" ? value.trim() : "";
}

export async function handleMcp(request, response) {
  cleanupSessions();
  if (request.method === "OPTIONS") {
    response.writeHead(204, { allow: "POST, DELETE" });
    response.end();
    return;
  }
  if (request.method === "GET") {
    response.writeHead(405, { allow: "POST, DELETE" });
    response.end();
    return;
  }
  if (request.method === "DELETE") {
    if (scopeForRequest(request) === null) {
      unauthorized(response);
      return;
    }
    const id = sessionId(request);
    if (id === "") {
      response.writeHead(400);
      response.end();
      return;
    }
    if (!sessions.has(id)) {
      writeJson(response, 404, jsonRpcError("MCP 会话不存在"));
      return;
    }
    sessions.delete(id);
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.method !== "POST") {
    response.writeHead(405, { allow: "POST, DELETE" });
    response.end();
    return;
  }

  const scope = scopeForRequest(request);
  if (scope === null) {
    unauthorized(response);
    return;
  }

  const id = sessionId(request);
  if (id !== "" && !sessions.has(id)) {
    writeJson(response, 404, jsonRpcError("MCP 会话不存在"));
    return;
  }

  let payload;
  try {
    const buffer = await readBodyBuffer(request);
    payload = JSON.parse(buffer.toString("utf8") || "{}");
  } catch (error) {
    writeJson(response, error.status ?? 400, jsonRpcError(`请求体不合法：${error.message}`, -32700));
    return;
  }

  let result;
  try {
    result = await handleRpc(scope, payload);
  } catch (error) {
    writeJson(response, 500, jsonRpcError(error.message));
    return;
  }

  const headers = {};
  const isInitialize = payload !== null
    && typeof payload === "object"
    && !Array.isArray(payload)
    && payload.method === "initialize";
  if (isInitialize && id === "") {
    const next = randomUUID();
    sessions.set(next, { createdAt: Date.now() });
    headers["mcp-session-id"] = next;
  }

  if (result === null) {
    response.writeHead(202, headers);
    response.end();
    return;
  }
  writeJson(response, 200, result, headers);
}
