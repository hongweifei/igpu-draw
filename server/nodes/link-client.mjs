// 反向链路客户端：内网节点主动向协调者轮询并执行请求，不开放入站端口。
//
// 由 IGPU_DRAW_NODE_LINK_URL 与 IGPU_DRAW_NODE_LINK_TOKEN 启用；每个请求都在
// 本机用第一个启用的管理员账号执行，作业与直连节点接口保持同一套语义。

import { withScope } from "../core/scopes.mjs";
import { db } from "../core/database.mjs";
import { nodeAgentRequest } from "./agent.mjs";

const REQUEST_TIMEOUT_MS = 70000;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 10000;
const DEFAULT_IDLE_MS = 200;

function sleep(milliseconds, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    timer.unref?.();
    signal?.addEventListener("abort", done, { once: true });
  });
}

function linkBaseUrl(value) {
  const text = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
  if (text === "") {
    return null;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  return text;
}

function adminScope() {
  const row = db().prepare(
    "SELECT id FROM users WHERE role = 'admin' AND disabled = 0 ORDER BY created_at, rowid LIMIT 1",
  ).get();
  if (row === undefined) {
    const error = new Error("链路节点没有可用的管理员账号");
    error.status = 503;
    throw error;
  }
  return { userId: row.id, key: row.id };
}

function idleDelay() {
  const raw = Number(process.env.IGPU_DRAW_NODE_LINK_POLL_MS);
  return Number.isFinite(raw) ? Math.min(5000, Math.max(0, Math.round(raw))) : DEFAULT_IDLE_MS;
}

async function coordinatorRequest(baseUrl, token, pathname, body, controller) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
  });
  const text = await response.text();
  let payload = null;
  if (text !== "") {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const message = typeof payload?.error === "string" ? payload.error : `协调者返回 ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return payload;
}

export function startNodeLinkClient() {
  const baseUrl = linkBaseUrl(process.env.IGPU_DRAW_NODE_LINK_URL);
  const token = typeof process.env.IGPU_DRAW_NODE_LINK_TOKEN === "string"
    ? process.env.IGPU_DRAW_NODE_LINK_TOKEN.trim()
    : "";
  if (baseUrl === null || token === "") {
    if (process.env.IGPU_DRAW_NODE_LINK_URL !== undefined || process.env.IGPU_DRAW_NODE_LINK_TOKEN !== undefined) {
      console.error("计算节点链路环境变量不完整或地址无效，未启动反向链路客户端。");
    }
    return null;
  }
  const controller = new AbortController();
  let stopped = false;
  let backoff = RECONNECT_MIN_MS;
  const delay = idleDelay();

  async function execute(request) {
    let status = 200;
    let body = null;
    let error = "";
    try {
      const url = new URL(request.path, "http://igpu-node-link.invalid");
      body = await withScope(adminScope(), () => nodeAgentRequest(
        request.method,
        url.pathname,
        url.searchParams,
        request.body ?? null,
      ));
    } catch (failure) {
      status = Number(failure.status) || 500;
      error = failure.message;
    }
    await coordinatorRequest(baseUrl, token, "/api/node-link/reply", {
      id: request.id,
      status,
      body,
      error,
    }, controller);
  }

  async function loop() {
    while (!stopped) {
      try {
        const payload = await coordinatorRequest(baseUrl, token, "/api/node-link/poll", undefined, controller);
        backoff = RECONNECT_MIN_MS;
        if (stopped) {
          return;
        }
        const request = payload?.request ?? null;
        if (request !== null && typeof request === "object") {
          await execute(request);
          continue;
        }
        await sleep(delay, controller.signal);
      } catch {
        if (stopped) {
          return;
        }
        await sleep(backoff, controller.signal);
        backoff = Math.min(RECONNECT_MAX_MS, backoff * 2);
      }
    }
  }

  void loop();
  return {
    stop() {
      stopped = true;
      controller.abort();
    },
  };
}
