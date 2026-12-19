// HTTP 基础设施：JSON 响应、请求体解析与静态资源分发。

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const LOCAL_ORIGIN_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

function trustedOrigin(value, port, hostHeader) {
  if (typeof value !== "string" || value === "" || value === "null") {
    return false;
  }
  let origin;
  try {
    origin = new URL(value);
  } catch {
    return false;
  }
  if (origin.protocol !== "http:" && origin.protocol !== "https:") {
    return false;
  }
  const expected = typeof hostHeader === "string" ? hostHeader.trim().toLowerCase() : "";
  if (expected !== "") {
    return origin.host.toLowerCase() === expected;
  }
  if (!LOCAL_ORIGIN_HOSTS.has(origin.hostname)) {
    return false;
  }
  return origin.port === "" || origin.port === String(port);
}

// 修改类接口只接受同源页面或本机命令行工具：
// JSON 内容类型会触发跨站预检，来源与 Sec-Fetch-Site 再挡住预检缺失的旧浏览器。
export function isTrustedMutation(request, port) {
  const contentType = String(request.headers["content-type"] ?? "").toLowerCase();
  const binaryUpload = contentType.startsWith("application/octet-stream");
  if (!contentType.startsWith("application/json") && !binaryUpload) {
    return false;
  }
  const site = request.headers["sec-fetch-site"];
  if (typeof site === "string" && site !== "same-origin" && site !== "none") {
    return false;
  }
  const origin = request.headers.origin;
  if (typeof origin === "string" && origin !== "") {
    return trustedOrigin(origin, port, request.headers.host);
  }
  return true;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

export function replyJson(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

// 附件响应头：微信 iOS 需要 application/octet-stream 才会进入下载流程，
// 其他浏览器保留媒体类型，由 Content-Disposition 触发下载并保留文件名。
export function attachmentHeaders(request, { fileName, mime, length }) {
  const userAgent = String(request?.headers?.["user-agent"] ?? "");
  const iosWeChat = /MicroMessenger/i.test(userAgent) && /iPhone|iPad|iPod/i.test(userAgent);
  const safeName = String(fileName).replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encodedName = encodeURIComponent(String(fileName)).replace(/'/g, "%27");
  return {
    "content-type": iosWeChat ? "application/octet-stream" : mime,
    "content-length": length,
    "content-disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
}

export function readBodyBuffer(request, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, "请求体过大"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

export function readJsonBody(request, maxBytes = 64 * 1024 * 1024) {
  return readBodyBuffer(request, maxBytes).then((buffer) => {
    const text = buffer.toString("utf8");
    try {
      return text === "" ? {} : JSON.parse(text);
    } catch (error) {
      throw new HttpError(400, `请求体不是合法的 JSON：${error.message}`);
    }
  });
}

function resolvePublicFile(publicDir, pathname) {
  let relative;
  try {
    relative = decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    return null;
  }
  if (relative.includes("\0")) {
    return null;
  }
  const file = path.resolve(publicDir, relative === "" ? "index.html" : relative);
  const inner = path.relative(publicDir, file);
  if (inner.startsWith("..") || path.isAbsolute(inner)) {
    return null;
  }
  return file;
}

export async function serveStatic(publicDir, pathname, response) {
  const file = resolvePublicFile(publicDir, pathname);
  if (file === null) {
    response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    response.end("禁止访问");
    return;
  }

  let info;
  try {
    info = await stat(file);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("未找到资源");
    return;
  }
  if (!info.isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("未找到资源");
    return;
  }

  response.writeHead(200, {
    "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
    "content-length": info.size,
    "cache-control": "no-cache",
  });
  const stream = createReadStream(file);
  stream.on("error", () => {
    response.destroy();
  });
  stream.pipe(response);
}
export function bearerToken(request) {
  const authorization = String(request.headers.authorization ?? "");
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}

export function requestContentLength(request) {
  const value = Number(request.headers["content-length"] ?? 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}
