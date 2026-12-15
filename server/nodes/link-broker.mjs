// 链路节点请求代理：协调者把节点客户端要执行的请求排队，等待节点主动轮询。
//
// 每个节点一条 FIFO；轮询请求可长等，节点取走一条请求后执行并把结果回传。
// 请求、轮询与令牌轮换都可能结束等待，进程退出时清理全部计时器。

import { randomUUID } from "node:crypto";

const DEFAULT_POLL_TIMEOUT_MS = 22000;
const MIN_POLL_TIMEOUT_MS = 1000;
const MAX_POLL_TIMEOUT_MS = 60000;

function configuredPollTimeout() {
  const raw = Number(process.env.IGPU_DRAW_NODE_LINK_POLL_TIMEOUT_MS);
  if (!Number.isFinite(raw)) {
    return DEFAULT_POLL_TIMEOUT_MS;
  }
  return Math.min(MAX_POLL_TIMEOUT_MS, Math.max(MIN_POLL_TIMEOUT_MS, Math.round(raw)));
}

const POLL_TIMEOUT_MS = configuredPollTimeout();
const states = new Map();
const requests = new Map();

export class LinkBrokerError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "LinkBrokerError";
    this.status = status;
  }
}

function stateFor(nodeId) {
  let state = states.get(nodeId);
  if (state === undefined) {
    state = { queue: [], waiters: [] };
    states.set(nodeId, state);
  }
  return state;
}

function publicRequest(entry) {
  return {
    id: entry.id,
    method: entry.method,
    path: entry.path,
    body: entry.body ?? null,
  };
}

function cleanupEntry(entry) {
  if (entry.timer !== null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.abortListener !== null && entry.signal !== undefined) {
    entry.signal.removeEventListener("abort", entry.abortListener);
    entry.abortListener = null;
  }
  requests.delete(entry.id);
}

function removeQueued(entry) {
  const state = states.get(entry.nodeId);
  if (state === undefined) {
    return;
  }
  const index = state.queue.indexOf(entry);
  if (index >= 0) {
    state.queue.splice(index, 1);
  }
}

function rejectEntry(entry, error) {
  if (entry.settled) {
    return;
  }
  entry.settled = true;
  removeQueued(entry);
  cleanupEntry(entry);
  entry.reject(error);
}

function resolveEntry(entry, reply) {
  if (entry.settled) {
    return;
  }
  entry.settled = true;
  cleanupEntry(entry);
  entry.resolve(reply);
}

function cleanupWaiter(waiter) {
  clearTimeout(waiter.timer);
  if (waiter.abortListener !== null && waiter.signal !== undefined) {
    waiter.signal.removeEventListener("abort", waiter.abortListener);
    waiter.abortListener = null;
  }
}

function finishWaiter(state, waiter, value) {
  if (waiter.done) {
    return;
  }
  waiter.done = true;
  cleanupWaiter(waiter);
  const index = state.waiters.indexOf(waiter);
  if (index >= 0) {
    state.waiters.splice(index, 1);
  }
  waiter.resolve(value);
}

function deliver(entry) {
  const state = stateFor(entry.nodeId);
  while (state.waiters.length > 0) {
    const waiter = state.waiters.shift();
    if (waiter.done) {
      continue;
    }
    waiter.done = true;
    cleanupWaiter(waiter);
    waiter.resolve({ request: publicRequest(entry) });
    return;
  }
  state.queue.push(entry);
}

// 协调者发起一条逻辑请求；节点轮询取走后通过 reply 回传结果。
export function enqueueLinkRequest(nodeId, { method = "GET", path, body }, { timeoutMs = 15000, signal } = {}) {
  if (typeof nodeId !== "string" || nodeId === "") {
    return Promise.reject(new LinkBrokerError("缺少计算节点标识", 400));
  }
  if (typeof path !== "string" || path === "") {
    return Promise.reject(new LinkBrokerError("链路请求缺少路径", 400));
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new LinkBrokerError("请求已取消", 499));
      return;
    }
    const entry = {
      id: randomUUID(),
      nodeId,
      method,
      path,
      body,
      resolve,
      reject,
      settled: false,
      timer: null,
      signal,
      abortListener: null,
    };
    requests.set(entry.id, entry);
    entry.timer = setTimeout(() => {
      rejectEntry(entry, new LinkBrokerError(
        `计算节点链路请求超时（${Math.round(Math.max(1000, timeoutMs) / 1000)} 秒）`,
        504,
      ));
    }, Math.max(1000, Number(timeoutMs) || 15000));
    if (signal !== undefined) {
      entry.abortListener = () => {
        rejectEntry(entry, new LinkBrokerError("请求已取消", 499));
      };
      signal.addEventListener("abort", entry.abortListener, { once: true });
    }
    deliver(entry);
  });
}

// 节点长轮询：有请求立即返回，否则最多等待 timeoutMs 后返回空请求。
export function pollLinkRequest(nodeId, timeoutMs = POLL_TIMEOUT_MS, { signal } = {}) {
  const state = stateFor(nodeId);
  if (signal?.aborted) {
    return Promise.resolve({ request: null });
  }
  while (state.queue.length > 0) {
    const entry = state.queue.shift();
    if (entry.settled) {
      continue;
    }
    return Promise.resolve({ request: publicRequest(entry) });
  }
  return new Promise((resolve) => {
    const waiter = { resolve, done: false, timer: null, signal, abortListener: null };
    waiter.timer = setTimeout(() => {
      finishWaiter(state, waiter, { request: null });
    }, Math.max(MIN_POLL_TIMEOUT_MS, Number(timeoutMs) || POLL_TIMEOUT_MS));
    if (signal !== undefined) {
      waiter.abortListener = () => finishWaiter(state, waiter, { request: null });
      signal.addEventListener("abort", waiter.abortListener, { once: true });
    }
    state.waiters.push(waiter);
  });
}

// 节点回传执行结果；节点标识必须与请求归属一致。
export function replyLinkRequest(nodeId, reply) {
  const id = typeof reply?.id === "string" ? reply.id : "";
  const entry = requests.get(id);
  if (entry === undefined || entry.nodeId !== nodeId || entry.settled) {
    throw new LinkBrokerError("链路请求不存在或已过期", 404);
  }
  const status = Number(reply.status);
  const normalized = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 200;
  resolveEntry(entry, {
    status: normalized,
    body: reply.body ?? null,
    error: typeof reply.error === "string" ? reply.error : "",
  });
  return true;
}

// 令牌轮换、删除或停用节点时立即结束该节点的等待与排队请求。
export function invalidateLinkNode(nodeId, reason = "节点链路已断开") {
  const state = states.get(nodeId);
  if (state !== undefined) {
    for (const waiter of [...state.waiters]) {
      finishWaiter(state, waiter, { request: null });
    }
    state.waiters = [];
    state.queue = [];
    states.delete(nodeId);
  }
  for (const entry of [...requests.values()]) {
    if (entry.nodeId === nodeId) {
      rejectEntry(entry, new LinkBrokerError(reason, 499));
    }
  }
}

function shutdownLinkBroker() {
  for (const entry of requests.values()) {
    clearTimeout(entry.timer);
  }
  for (const state of states.values()) {
    for (const waiter of state.waiters) {
      cleanupWaiter(waiter);
    }
  }
  requests.clear();
  states.clear();
}

process.once("exit", shutdownLinkBroker);
