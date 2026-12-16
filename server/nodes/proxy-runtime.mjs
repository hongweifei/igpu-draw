// 节点代理运行时：在进程内构造合成请求并执行节点白名单 API，捕获完整响应。
//
// 直连 HTTP 接口与链路客户端共用同一套执行逻辑；响应以状态码、头与 base64
// 请求体返回，调用方负责解码。路径策略由 proxy-policy.mjs 决定。

import { Readable, Writable } from "node:stream";
import { HttpError } from "../core/http.mjs";
import { clampForwardDepth } from "./forward-depth.mjs";
import { isNodeProxyPath } from "./proxy-policy.mjs";

export function proxyHeaders(value) {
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

export class SyntheticResponse extends Writable {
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

export function proxyTarget(methodValue, pathValue, queryValue, { upload = false } = {}) {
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

export function decorateSyntheticRequest(stream, method, url, headers) {
  stream.method = method;
  stream.url = `${url.pathname}${url.search}`;
  stream.headers = headers;
  stream.httpVersion = "1.1";
  stream.httpVersionMajor = 1;
  stream.httpVersionMinor = 1;
  stream.socket = { remoteAddress: "127.0.0.1" };
  return stream;
}

export async function runProxyHandler(request, response, url, identity, proxyDepth = 0) {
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

export async function executeProxyRequest(body, identityFor) {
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
  return runProxyHandler(request, response, url, identityFor(), proxyDepth);
}
