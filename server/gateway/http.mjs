// 对外网关 HTTP：OpenAI 兼容的模型、聊天、图片与视频接口。
//
// 所有接口都要求 Authorization: Bearer <网关密钥>；密钥确定账号范围后，
// 模型、结果与文件都按该账号隔离。接口返回 OpenAI 风格的错误对象。

import { randomUUID } from "node:crypto";
import { readBodyBuffer } from "../core/http.mjs";
import { withScope } from "../core/scopes.mjs";
import { getResultImage, getResultVideo } from "../results/index.mjs";
import { writeResultImage } from "../results/media.mjs";
import { openRouteChat, routeChat } from "./chat.mjs";
import { mediaUrl, routeMedia } from "./media.mjs";
import { scopeFromGatewayKey } from "./keys.mjs";
import { GatewayError, gatewayModels, resolveRoute } from "./resolve.mjs";
import { recordGatewayRoute } from "./stats.mjs";

const JSON_LIMIT = 64 * 1024 * 1024;
const MAX_IMAGES = 8;

function gatewayError(response, error) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const status = Number(error.status) || 500;
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify({
    error: {
      message: error.message,
      type: error.type ?? "server_error",
      code: error.code ?? null,
    },
  }));
}

function bearer(request) {
  const authorization = String(request.headers.authorization ?? "");
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

function requireScope(request) {
  const token = bearer(request);
  if (token === "") {
    throw new GatewayError(401, "缺少网关密钥", "authentication_error");
  }
  const scope = scopeFromGatewayKey(token);
  if (scope === null) {
    throw new GatewayError(401, "网关密钥无效", "authentication_error");
  }
  return scope;
}

async function readJson(request) {
  const buffer = await readBodyBuffer(request, JSON_LIMIT);
  const text = buffer.toString("utf8");
  try {
    return text === "" ? {} : JSON.parse(text);
  } catch (error) {
    throw new GatewayError(400, `请求体不是合法的 JSON：${error.message}`);
  }
}

function parseDisposition(value) {
  const name = /(?:^|;)\s*name="([^"]*)"/i.exec(value);
  const filename = /(?:^|;)\s*filename="([^"]*)"/i.exec(value);
  return {
    name: name?.[1] ?? "",
    filename: filename?.[1] ?? "",
  };
}

function parseMultipart(buffer, contentType) {
  const matched = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = matched?.[1] ?? matched?.[2]?.trim();
  if (!boundary) {
    throw new GatewayError(400, "multipart 请求缺少 boundary");
  }
  const delimiter = Buffer.from(`--${boundary}`);
  const parts = [];
  let position = buffer.indexOf(delimiter);
  while (position !== -1) {
    const start = position + delimiter.length;
    if (buffer.slice(start, start + 2).toString() === "--") {
      break;
    }
    const headerStart = start + 2;
    const headerEnd = buffer.indexOf(Buffer.from("\r\n\r\n"), headerStart);
    if (headerEnd === -1) {
      break;
    }
    const headerText = buffer.slice(headerStart, headerEnd).toString("utf8");
    const next = buffer.indexOf(delimiter, headerEnd + 4);
    if (next === -1) {
      break;
    }
    let bodyEnd = next;
    if (buffer.subarray(bodyEnd - 2, bodyEnd).toString() === "\r\n") {
      bodyEnd -= 2;
    }
    const headers = new Map();
    for (const line of headerText.split("\r\n")) {
      const index = line.indexOf(":");
      if (index > 0) {
        headers.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim());
      }
    }
    const disposition = parseDisposition(headers.get("content-disposition") ?? "");
    parts.push({
      name: disposition.name,
      filename: disposition.filename,
      type: headers.get("content-type") ?? "application/octet-stream",
      data: buffer.subarray(headerEnd + 4, bodyEnd),
    });
    position = next;
  }
  return parts;
}

function sniffImage(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return "image/png";
}

function imagePart(part) {
  const mime = part.type.startsWith("image/") ? part.type : sniffImage(part.data);
  return { mime, data: part.data.toString("base64") };
}

async function multipartBody(request) {
  const buffer = await readBodyBuffer(request, JSON_LIMIT);
  const parts = parseMultipart(buffer, String(request.headers["content-type"] ?? ""));
  const fields = new Map();
  const images = [];
  let mask = "";
  for (const part of parts) {
    if (part.filename !== "") {
      if (part.name === "mask") {
        mask = imagePart(part).data;
      } else if (part.name.startsWith("image")) {
        images.push(imagePart(part));
      }
      continue;
    }
    fields.set(part.name, part.data.toString("utf8"));
  }
  if (images.length === 0) {
    throw new GatewayError(400, "图片编辑需要上传 image 文件");
  }
  if (images.length > MAX_IMAGES) {
    throw new GatewayError(400, `一次最多上传 ${MAX_IMAGES} 张图片`);
  }
  const body = {
    model: fields.get("model"),
    prompt: fields.get("prompt") ?? "",
    negative_prompt: fields.get("negative_prompt") ?? "",
    size: fields.get("size"),
    n: fields.get("n"),
    seed: fields.get("seed"),
    steps: fields.get("steps"),
    cfg_scale: fields.get("cfg_scale"),
    timeout_ms: fields.get("timeout_ms"),
    response_format: fields.get("response_format"),
    loras: fields.get("loras"),
    references: images,
  };
  if (mask !== "") {
    body.mask = mask;
  }
  return body;
}

function mediaResponse(origin, media, responseFormat, kind) {
  return media.map((item) => responseFormat === "url"
    ? { url: mediaUrl(origin, item, kind) }
    : { b64_json: item.data });
}

function chatMessage(result) {
  const message = {
    role: "assistant",
    content: result.text,
  };
  if (result.reasoning !== "") {
    message.reasoning_content = result.reasoning;
  }
  if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
    message.tool_calls = result.toolCalls.map((call, index) => ({
      id: call.id || `call_${index}`,
      type: "function",
      function: { name: call.name, arguments: call.arguments },
    }));
  }
  return message;
}

function streamChunk(id, model, delta, finishReason = null) {
  return {
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

async function trackRoute(scope, route, operation, extra = null) {
  const started = Date.now();
  try {
    const result = await operation();
    recordGatewayRoute(scope, route.id, {
      ok: true,
      nodeId: route.targets?.[0]?.nodeId ?? "",
      ms: Date.now() - started,
      ...(extra === null ? {} : extra(result)),
    });
    return result;
  } catch (error) {
    recordGatewayRoute(scope, route.id, {
      ok: false,
      nodeId: route.targets?.[0]?.nodeId ?? "",
      ms: Date.now() - started,
      error: error.message,
    });
    throw error;
  }
}

async function streamChat(response, request, route, body, scope) {
  const started = Date.now();
  const controller = new AbortController();
  response.on("close", () => controller.abort());
  let stream;
  try {
    ({ stream } = await openRouteChat(route, body, { signal: controller.signal }));
  } catch (error) {
    recordGatewayRoute(scope, route.id, {
      ok: false,
      nodeId: route.targets?.[0]?.nodeId ?? "",
      ms: Date.now() - started,
      error: error.message,
    });
    throw error;
  }
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  response.flushHeaders?.();
  const id = `chatcmpl-${randomUUID()}`;
  const write = (value) => {
    if (!response.writableEnded && !response.destroyed) {
      response.write(`data: ${JSON.stringify(value)}\n\n`);
    }
  };
  write(streamChunk(id, route.id, { role: "assistant", content: "" }));
  let finishReason = null;
  let usage = null;
  try {
    for await (const event of stream) {
      if (event.type === "text") {
        write(streamChunk(id, route.id, { content: event.text }));
      } else if (event.type === "reasoning") {
        write(streamChunk(id, route.id, { reasoning_content: event.text }));
      } else if (event.type === "tool") {
        const call = { index: event.index, type: "function", function: {} };
        if (event.id !== "") {
          call.id = event.id;
        }
        if (event.name !== "") {
          call.function.name = event.name;
        }
        if (event.arguments !== "") {
          call.function.arguments = event.arguments;
        }
        write(streamChunk(id, route.id, { tool_calls: [call] }));
      } else if (event.type === "end") {
        finishReason = event.finishReason ?? "stop";
        usage = event.usage ?? null;
      }
    }
    write(streamChunk(id, route.id, {}, finishReason));
    if (!response.writableEnded) {
      response.write("data: [DONE]\n\n");
      response.end();
    }
    recordGatewayRoute(scope, route.id, {
      ok: true,
      nodeId: route.targets?.[0]?.nodeId ?? "",
      ms: Date.now() - started,
      usage,
    });
  } catch (error) {
    recordGatewayRoute(scope, route.id, {
      ok: false,
      nodeId: route.targets?.[0]?.nodeId ?? "",
      ms: Date.now() - started,
      error: error.message,
    });
    if (!response.writableEnded) {
      write({ error: { message: error.message, type: error.type ?? "upstream_error", code: null } });
      response.write("data: [DONE]\n\n");
      response.end();
    }
  }
}

async function handle(request, response, url, origin, scope) {
  if (request.method === "GET" && url.pathname === "/v1/models") {
    const data = await gatewayModels(scope);
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({ object: "list", data }));
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
    const body = await readJson(request);
    const route = await resolveRoute(scope, body.model, "text");
    if (body.stream === true) {
      await streamChat(response, request, route, body, scope);
      return;
    }
    const { result } = await trackRoute(
      scope,
      route,
      () => routeChat(route, body),
      (value) => ({ usage: value.result.usage ?? null }),
    );
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({
      id: `chatcmpl-${randomUUID()}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: route.id,
      choices: [{
        index: 0,
        message: chatMessage(result),
        finish_reason: result.finishReason ?? "stop",
      }],
      ...(result.usage === null || result.usage === undefined ? {} : { usage: result.usage }),
    }));
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/images/generations") {
    const body = await readJson(request);
    const route = await resolveRoute(scope, body.model, "image");
    const generated = await trackRoute(
      scope,
      route,
      () => routeMedia(route, body, "image"),
      (value) => ({ media: value.media.length }),
    );
    const responseFormat = body.response_format === "url" ? "url" : "b64_json";
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({
      created: Math.floor(Date.now() / 1000),
      data: mediaResponse(origin, generated.media, responseFormat, "image"),
    }));
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/images/edits") {
    const body = await multipartBody(request);
    const route = await resolveRoute(scope, body.model, "image");
    const generated = await trackRoute(
      scope,
      route,
      () => routeMedia(route, body, "image"),
      (value) => ({ media: value.media.length }),
    );
    const responseFormat = body.response_format === "url" ? "url" : "b64_json";
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({
      created: Math.floor(Date.now() / 1000),
      data: mediaResponse(origin, generated.media, responseFormat, "image"),
    }));
    return;
  }

  if (request.method === "POST" && url.pathname === "/v1/videos/generations") {
    const body = await readJson(request);
    const route = await resolveRoute(scope, body.model, "video");
    const generated = await trackRoute(
      scope,
      route,
      () => routeMedia(route, body, "video"),
      (value) => ({ media: value.media.length }),
    );
    const responseFormat = body.response_format === "url" ? "url" : "b64_json";
    response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify({
      created: Math.floor(Date.now() / 1000),
      data: mediaResponse(origin, generated.media, responseFormat, "video"),
    }));
    return;
  }

  const media = /^\/v1\/media\/([^/]+)\/(image|video)\/(\d+)$/.exec(url.pathname);
  if (request.method === "GET" && media !== null) {
    const item = media[2] === "image"
      ? await getResultImage(media[1], media[3])
      : await getResultVideo(media[1], media[3]);
    if (item === null) {
      throw new GatewayError(404, "结果媒体不存在");
    }
    writeResultImage(response, item);
    return;
  }

  throw new GatewayError(404, "未知网关接口", "not_found");
}

export async function handleGateway(request, response, url) {
  if (!url.pathname.startsWith("/v1/") && url.pathname !== "/v1") {
    return false;
  }
  try {
    const scope = requireScope(request);
    const host = String(request.headers.host ?? "127.0.0.1:8765").replace(/[^\w.:[\]-]/g, "");
    const origin = `http://${host}`;
    await withScope(scope, () => handle(request, response, url, origin, scope));
  } catch (error) {
    gatewayError(response, error);
  }
  return true;
}
