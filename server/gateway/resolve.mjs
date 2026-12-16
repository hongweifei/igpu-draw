// 网关路由解析：按自动路由标识与输出类型选择目标。

import { activeNodeId } from "../nodes/active.mjs";
import { autoRoutes, gatewayModelView } from "./routes.mjs";

export class GatewayError extends Error {
  constructor(status, message, type = "invalid_request_error") {
    super(message);
    this.status = status;
    this.type = type;
  }
}

export async function gatewayModels(scope) {
  const routes = await autoRoutes(scope);
  return routes.map(gatewayModelView);
}

function findById(routes, wanted) {
  return routes.find((route) => route.id === wanted);
}

function fallbackRoute(routes, output, scope) {
  const matching = routes.filter((route) => route.output.includes(output));
  if (output !== "image") {
    return matching[0];
  }
  const nodeTargets = matching.filter((route) => route.targets[0].kind === "node");
  const active = activeNodeId(scope);
  return nodeTargets.find((route) => route.targets[0].nodeId === active)
    ?? nodeTargets.find((route) => route.targets[0].nodeId === "local")
    ?? nodeTargets[0]
    ?? matching[0];
}

export async function resolveRoute(scope, modelId, output) {
  const routes = await autoRoutes(scope);
  const wanted = typeof modelId === "string" ? modelId.trim() : "";
  const route = wanted === ""
    ? fallbackRoute(routes, output, scope)
    : findById(routes, wanted);
  if (route === undefined) {
    throw new GatewayError(404, `网关模型不存在：${modelId}`, "model_not_found");
  }
  if (!route.output.includes(output)) {
    throw new GatewayError(400, `模型 ${route.id} 不支持输出 ${output}`);
  }
  return route;
}
