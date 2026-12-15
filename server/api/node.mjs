// 直连节点接口：每个 iGPU Draw 都可作为其他实例的 HTTP 计算节点。
//
// 路由对外公开但在处理函数内用网关密钥鉴权；请求交给统一的节点代理服务，
// 与反向链路客户端执行同一套业务逻辑。作业按令牌账号范围执行。

import { HttpError, bearerToken, readJsonBody } from "../core/http.mjs";
import { withScope } from "../core/scopes.mjs";
import { scopeFromGatewayKey } from "../gateway/keys.mjs";
import { nodeAgentRequest } from "../nodes/agent.mjs";
import { get, post, postJson } from "./define.mjs";

const PUBLIC = { public: true };
const NODE_PROXY_JSON_LIMIT = 96 * 1024 * 1024;

async function withNodeScope(request, operation) {
  const token = bearerToken(request);
  if (token === "") {
    throw new HttpError(401, "缺少网关密钥");
  }
  const scope = scopeFromGatewayKey(token);
  if (scope === null) {
    throw new HttpError(401, "网关密钥无效");
  }
  return withScope(scope, operation);
}

function dispatch(request, url, body = null) {
  return withNodeScope(
    request,
    () => nodeAgentRequest(request.method, url.pathname, url.searchParams, body),
  );
}

export const routes = [
  get(/^\/api\/node\/metrics$/, (match, request, url) => dispatch(request, url), PUBLIC),
  post(/^\/api\/node\/proxy$/, async (match, request, url) => {
    const body = await readJsonBody(request, NODE_PROXY_JSON_LIMIT);
    return dispatch(request, url, body);
  }, PUBLIC),
  get(/^\/api\/node\/info$/, (match, request, url) => dispatch(request, url), PUBLIC),
  postJson(/^\/api\/node\/jobs$/, (body, { request, url }) => dispatch(request, url, body), PUBLIC),
  get(/^\/api\/node\/jobs\/([^/]+)$/, (match, request, url) => dispatch(request, url), PUBLIC),
  post(/^\/api\/node\/jobs\/([^/]+)\/cancel$/, (match, request, url) => dispatch(request, url), PUBLIC),
  get(/^\/api\/node\/loras$/, (match, request, url) => dispatch(request, url), PUBLIC),
];
