// HTTP 接口表：领域路由按资源拆分，入口只负责按方法与路径匹配。
//
// 处理函数返回载荷时统一序列化为 JSON；已经直接写响应的接口返回 undefined。

import { replyJson } from "../core/http.mjs";
import { scopeFromRequest } from "../core/auth.mjs";
import { withScope } from "../core/scopes.mjs";
import { routes as authRoutes } from "./auth.mjs";
import { routes as assistantRoutes } from "./assistant.mjs";
import { routes as catalogRoutes } from "./catalog.mjs";
import { routes as downloadRoutes } from "./downloads.mjs";
import { routes as engineRoutes } from "./engines.mjs";
import { routes as gatewayRoutes } from "./gateway.mjs";
import { routes as onlineRoutes } from "./online.mjs";
import { routes as generationRoutes } from "./generation.mjs";
import { routes as jobRoutes } from "./jobs.mjs";
import { routes as loraRoutes } from "./loras.mjs";
import { routes as modelRoutes } from "./models.mjs";
import { routes as resultRoutes } from "./results.mjs";
import { routes as workflowRoutes } from "./workflows.mjs";

const routes = [
  ...authRoutes,
  ...downloadRoutes,
  ...catalogRoutes,
  ...modelRoutes,
  ...loraRoutes,
  ...engineRoutes,
  ...gatewayRoutes,
  ...onlineRoutes,
  ...generationRoutes,
  ...assistantRoutes,
  ...resultRoutes,
  ...workflowRoutes,
  ...jobRoutes,
];

export async function handleApi(request, response, url) {
  for (const route of routes) {
    if (route.method !== request.method) {
      continue;
    }
    const match = route.pattern.exec(url.pathname);
    if (match === null) {
      continue;
    }
    const publicAuth = url.pathname.startsWith("/api/auth/");
    const scope = scopeFromRequest(request);
    if (!publicAuth && scope === null) {
      replyJson(response, 401, { error: "请先登录" });
      return true;
    }
    const payload = scope === null
      ? await route.handle(match, request, url, response)
      : await withScope(scope, () => route.handle(match, request, url, response));
    if (payload !== undefined) {
      replyJson(response, 200, payload);
    }
    return true;
  }
  return false;
}
