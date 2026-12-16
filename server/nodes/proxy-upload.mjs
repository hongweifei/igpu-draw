// 节点代理分块上传会话：start -> chunk* -> finish / abort。
//
// import-upload 路径使用流式转发，避免把大文件整份缓存在内存；会话按账号
// 隔离并有超时清理，进程退出时释放剩余计时器与流。

import { randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import { HttpError } from "../core/http.mjs";
import { clampForwardDepth } from "./forward-depth.mjs";
import {
  SyntheticResponse,
  decorateSyntheticRequest,
  proxyHeaders,
  proxyTarget,
  runProxyHandler,
} from "./proxy-runtime.mjs";

const UPLOAD_SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const uploadSessions = new Map();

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

function requireUploadSession(body, ownerId) {
  const id = typeof body.id === "string" ? body.id : "";
  if (id === "") {
    throw new HttpError(400, "缺少上传会话标识");
  }
  const session = uploadSessions.get(id);
  if (session === undefined) {
    throw new HttpError(404, "上传会话不存在或已过期");
  }
  if (session.userId !== ownerId) {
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

export async function startUploadProxy(body, identityFor) {
  const { method, url } = proxyTarget(body.method, body.path, body.query, { upload: true });
  const headers = proxyHeaders(body.headers);
  const request = decorateSyntheticRequest(new PassThrough(), method, url, headers);
  const response = new SyntheticResponse();
  const identity = identityFor();
  const proxyDepth = clampForwardDepth(body.proxyDepth, 0);
  const uploadId = randomUUID();
  const session = {
    id: uploadId,
    userId: identity.scope.userId,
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

export async function chunkUploadProxy(body, ownerId) {
  const session = requireUploadSession(body, ownerId);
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

export async function finishUploadProxy(body, ownerId) {
  const session = requireUploadSession(body, ownerId);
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

export async function abortUploadProxy(body, ownerId) {
  const id = typeof body.id === "string" ? body.id : "";
  if (id === "") {
    throw new HttpError(400, "缺少上传会话标识");
  }
  const session = uploadSessions.get(id);
  if (session === undefined) {
    return { ok: true };
  }
  if (session.userId !== ownerId) {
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
