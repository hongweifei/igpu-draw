// 当前远程节点的通用 API 代理：把白名单请求转发到节点执行并回写原始响应。
//
// 普通请求读取原始请求体后以 base64 交给节点；import-upload 上传路径改用
// 分块流式转发，避免把大文件整份缓存在内存。写操作成功后刷新节点缓存信息。

import { HttpError, readBodyBuffer } from "../core/http.mjs";
import { activeNodeId } from "./active.mjs";
import {
  abortNodeUploadProxy,
  finishNodeUploadProxy,
  requestNodeProxy,
  sendNodeUploadProxyChunk,
  startNodeUploadProxy,
} from "./client.mjs";
import { isNodeProxyPath, refreshesNodeCatalog } from "./proxy-policy.mjs";
import { refreshNodes } from "./catalog-cache.mjs";
import { requireEnabledNode } from "./registry.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";

const PROXY_BODY_LIMIT = 64 * 1024 * 1024;
const UPLOAD_CHUNK_SIZE = 3 * 1024 * 1024;
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const SKIP_REQUEST_HEADERS = new Set([
  "cookie",
  "host",
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "expect",
]);

function forwardRequestHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = name.toLowerCase();
    if (SKIP_REQUEST_HEADERS.has(key) || value === undefined) {
      continue;
    }
    result[key] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return result;
}

function cleanResponseHeaders(headers) {
  const result = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || value === undefined || value === null) {
      continue;
    }
    result[key] = Array.isArray(value) ? value.map(String) : String(value);
  }
  return result;
}

async function proxyUploadRequest(request, response, url, node, proxyDepth = 0) {
  const controller = new AbortController();
  let uploadId = null;
  let aborted = false;
  const abort = () => {
    if (aborted) {
      return;
    }
    aborted = true;
    controller.abort();
  };
  const onRequestAborted = () => abort();
  const onRequestError = () => abort();
  const onResponseClose = () => {
    if (!response.writableEnded) {
      abort();
    }
  };
  request.on("aborted", onRequestAborted);
  request.on("error", onRequestError);
  response.on("close", onResponseClose);
  try {
    uploadId = await startNodeUploadProxy(node, {
      method: request.method,
      path: url.pathname,
      query: url.search,
      headers: forwardRequestHeaders(request.headers),
    }, { proxyDepth });
    if (aborted) {
      throw new HttpError(499, "上传已取消");
    }
    let pending = [];
    let pendingLength = 0;
    const flush = async () => {
      if (pendingLength === 0) {
        return;
      }
      const buffer = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingLength);
      pending = [];
      pendingLength = 0;
      await sendNodeUploadProxyChunk(node, uploadId, buffer, { signal: controller.signal });
    };
    for await (const chunk of request) {
      if (aborted) {
        break;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      pending.push(buffer);
      pendingLength += buffer.length;
      if (pendingLength >= UPLOAD_CHUNK_SIZE) {
        await flush();
      }
    }
    if (aborted) {
      throw new HttpError(499, "上传已取消");
    }
    await flush();
    const result = await finishNodeUploadProxy(node, uploadId, { signal: controller.signal });
    uploadId = null;
    if (
      refreshesNodeCatalog(request.method, url.pathname)
      && result.status >= 200
      && result.status < 300
    ) {
      await refreshNodes([node.id]).catch(() => {});
    }
    const status = Number.isInteger(result.status) && result.status >= 100 && result.status <= 599
      ? result.status
      : 502;
    if (!response.destroyed && !response.writableEnded) {
      response.writeHead(status, cleanResponseHeaders(result.headers));
      response.end(Buffer.from(result.bodyBase64, "base64"));
    }
    return true;
  } catch (error) {
    const id = uploadId;
    uploadId = null;
    if (id !== null) {
      await abortNodeUploadProxy(node, id).catch(() => {});
    }
    if (aborted) {
      return true;
    }
    throw error;
  } finally {
    request.off("aborted", onRequestAborted);
    request.off("error", onRequestError);
    response.off("close", onResponseClose);
  }
}

export async function proxyActiveNodeRequest(request, response, url, scope, { proxyDepth = 0 } = {}) {
  const active = activeNodeId(scope);
  if (active === "local" || !isNodeProxyPath(url.pathname)) {
    return false;
  }
  const depth = clampForwardDepth(proxyDepth, 0);
  if (depth >= MAX_NODE_FORWARD_DEPTH) {
    throw new HttpError(508, "节点转发层级超出限制");
  }
  const nextDepth = depth + 1;
  const node = requireEnabledNode(active);
  if (request.method === "POST" && url.pathname.endsWith("/import-upload")) {
    return proxyUploadRequest(request, response, url, node, nextDepth);
  }
  const body = await readBodyBuffer(request, PROXY_BODY_LIMIT);
  const payload = {
    method: request.method,
    path: url.pathname,
    query: url.search,
    headers: forwardRequestHeaders(request.headers),
    bodyBase64: body.length > 0 ? body.toString("base64") : "",
  };
  const result = await requestNodeProxy(node, payload, { proxyDepth: nextDepth });
  if (
    refreshesNodeCatalog(request.method, url.pathname)
    && result.status >= 200
    && result.status < 300
  ) {
    await refreshNodes([node.id]).catch(() => {});
  }
  const status = Number.isInteger(result.status) && result.status >= 100 && result.status <= 599
    ? result.status
    : 502;
  response.writeHead(status, cleanResponseHeaders(result.headers));
  response.end(Buffer.from(result.bodyBase64, "base64"));
  return true;
}
