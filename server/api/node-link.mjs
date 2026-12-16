// 反向链路接口：链路节点主动轮询请求并回传执行结果。
//
// 接口对外公开但使用链路令牌鉴权；轮询同时刷新节点的在线状态与最后可见时间。

import { HttpError, bearerToken } from "../core/http.mjs";
import { pollLinkRequest, replyLinkRequest } from "../nodes/link-broker.mjs";
import { markNodeSeen } from "../nodes/catalog-cache.mjs";
import { linkNodeFromToken } from "../nodes/registry.mjs";
import { post, postJson } from "./define.mjs";

const PUBLIC = { public: true };

function requireLinkNode(request) {
  const token = bearerToken(request);
  if (token === "") {
    throw new HttpError(401, "缺少链路令牌");
  }
  const node = linkNodeFromToken(token);
  if (node === null) {
    throw new HttpError(401, "链路令牌无效");
  }
  if (node.enabled !== true) {
    throw new HttpError(403, "计算节点已停用");
  }
  return node;
}

export const routes = [
  post(/^\/api\/node-link\/poll$/, (match, request, url, response) => {
    const node = requireLinkNode(request);
    markNodeSeen(node.id);
    const controller = new AbortController();
    response.on("close", () => controller.abort());
    return pollLinkRequest(node.id, undefined, { signal: controller.signal }).then((payload) =>
      (response.destroyed || response.writableEnded ? undefined : payload));
  }, PUBLIC),
  postJson(/^\/api\/node-link\/reply$/, (body, { request }) => {
    const node = requireLinkNode(request);
    if (body === null || typeof body !== "object" || Array.isArray(body) || typeof body.id !== "string") {
      throw new HttpError(400, "链路回复格式不正确");
    }
    markNodeSeen(node.id);
    replyLinkRequest(node.id, {
      id: body.id,
      status: body.status,
      body: body.body ?? null,
      error: typeof body.error === "string" ? body.error : "",
    });
    return { ok: true };
  }, PUBLIC),
];
