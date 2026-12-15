// HTTP 接口表：领域路由按资源拆分，入口只负责按方法与路径匹配。
//
// 处理函数返回载荷时统一序列化为 JSON；已经直接写响应的接口返回 undefined。
// 访问范围由路由声明：未声明 public 的接口要求登录，admin 接口还要求管理员角色。
// 当前账号选择了远程节点时，白名单内的本机工作台接口会透明代理到该节点。

import { replyJson } from "../core/http.mjs";
import { isAdmin, requestIdentity } from "../core/auth.mjs";
import { withScope } from "../core/scopes.mjs";
import { routes as authRoutes } from "./auth.mjs";
import { routes as userRoutes } from "./users.mjs";
import { routes as requestRoutes } from "./requests.mjs";
import { routes as assistantRoutes } from "./assistant.mjs";
import { routes as catalogRoutes } from "./catalog.mjs";
import { routes as directoryRoutes } from "./directories.mjs";
import { routes as downloadRoutes } from "./downloads.mjs";
import { routes as engineRoutes } from "./engines.mjs";
import { routes as runtimeSettingsRoutes } from "./runtime-settings.mjs";
import { routes as gatewayRoutes } from "./gateway.mjs";
import { routes as onlineRoutes } from "./online.mjs";
import { routes as generationRoutes } from "./generation.mjs";
import { routes as jobRoutes } from "./jobs.mjs";
import { routes as loraRoutes } from "./loras.mjs";
import { routes as modelRoutes } from "./models.mjs";
import { routes as resultRoutes } from "./results.mjs";
import { routes as workflowRoutes } from "./workflows.mjs";
import { routes as nodeRoutes } from "./node.mjs";
import { routes as nodeLinkRoutes } from "./node-link.mjs";
import { routes as nodeManagementRoutes } from "./nodes.mjs";
import { proxyActiveNodeRequest } from "../nodes/proxy.mjs";

const routes = [
  ...authRoutes,
  ...directoryRoutes,
  ...userRoutes,
  ...requestRoutes,
  ...downloadRoutes,
  ...catalogRoutes,
  ...modelRoutes,
  ...loraRoutes,
  ...engineRoutes,
  ...runtimeSettingsRoutes,
  ...gatewayRoutes,
  ...onlineRoutes,
  ...generationRoutes,
  ...assistantRoutes,
  ...resultRoutes,
  ...workflowRoutes,
  ...jobRoutes,
  ...nodeRoutes,
  ...nodeLinkRoutes,
  ...nodeManagementRoutes,
];

export async function handleApi(request, response, url, options = {}) {
  for (const route of routes) {
    if (route.method !== request.method) {
      continue;
    }
    const match = route.pattern.exec(url.pathname);
    if (match === null) {
      continue;
    }
    const identity = route.public
      ? null
      : (options.identity !== undefined ? options.identity : requestIdentity(request));
    if (!route.public && identity === null) {
      replyJson(response, 401, { error: "请先登录" });
      return true;
    }
    if (route.adminOnly && !isAdmin(identity?.user)) {
      replyJson(response, 403, { error: "需要管理员权限" });
      return true;
    }
    if (
      options.skipNodeProxy !== true
      && identity !== null
      && identity.scope !== undefined
      && await proxyActiveNodeRequest(request, response, url, identity.scope, {
        proxyDepth: options.proxyDepth ?? 0,
      })
    ) {
      return true;
    }
    const payload = identity === null
      ? await route.handle(match, request, url, response)
      : await withScope(identity.scope, () => route.handle(match, request, url, response));
    if (payload !== undefined) {
      replyJson(response, 200, payload);
    }
    return true;
  }
  return false;
}
