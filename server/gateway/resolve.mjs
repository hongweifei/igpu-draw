// 网关路由解析：按对外路由标识与输出类型选择路由。

import { gatewayConfig } from "./config.mjs";

export class GatewayError extends Error {
  constructor(status, message, type = "invalid_request_error") {
    super(message);
    this.status = status;
    this.type = type;
  }
}

export function gatewayModels(scope) {
  const config = gatewayConfig(scope);
  if (!config.enabled) {
    throw new GatewayError(403, "网关未启用", "permission_error");
  }
  return config.routes
    .filter((route) => route.enabled)
    .map((route) => ({
      id: route.id,
      object: "model",
      created: 0,
      owned_by: "igpu-draw",
      label: route.label,
      input: route.input,
      output: route.output,
    }));
}

export function resolveRoute(scope, modelId, output) {
  const config = gatewayConfig(scope);
  if (!config.enabled) {
    throw new GatewayError(403, "网关未启用", "permission_error");
  }
  const enabled = config.routes.filter((route) => route.enabled);
  let route;
  if (typeof modelId === "string" && modelId.trim() !== "") {
    route = enabled.find((item) => item.id === modelId.trim());
    if (route === undefined) {
      throw new GatewayError(404, `网关路由不存在：${modelId}`, "model_not_found");
    }
  } else {
    route = enabled.find((item) => item.output.includes(output));
    if (route === undefined) {
      throw new GatewayError(400, `没有输出${output}的网关路由`);
    }
  }
  if (!route.output.includes(output)) {
    throw new GatewayError(400, `路由 ${route.id} 不支持输出 ${output}`);
  }
  return route;
}
