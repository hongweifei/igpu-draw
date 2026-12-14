// 网关路由开关：按账号保存关闭的路由标识。
//
// 路由本身继续自动生成；这里只保存哪些路由暂时不可用，避免改动在线模型
// 或本地预设配置。关闭的标识使用账号文档保存，与网关令牌同属当前账号。

import { deleteDocument, readDocument, writeDocument } from "../core/documents.mjs";
import { currentScope } from "../core/scopes.mjs";

const KIND = "gateway-routes";
const NAME = "disabled";

export function disabledGatewayRoutes(scope = currentScope()) {
  const value = readDocument(KIND, NAME, scope);
  if (value === null) {
    return new Set();
  }
  if (!Array.isArray(value)) {
    throw new Error("网关路由开关设置格式不正确");
  }
  return new Set(value.filter((item) => typeof item === "string" && item !== ""));
}

export function setGatewayRouteEnabled(id, enabled, scope = currentScope()) {
  const routeId = typeof id === "string" ? id.trim() : "";
  if (routeId === "" || routeId.length > 240) {
    throw new Error("网关路由标识无效");
  }
  const disabled = disabledGatewayRoutes(scope);
  if (enabled) {
    disabled.delete(routeId);
  } else {
    disabled.add(routeId);
  }
  if (disabled.size === 0) {
    deleteDocument(KIND, NAME, scope);
  } else {
    writeDocument(KIND, NAME, [...disabled], { scope });
  }
  return { id: routeId, enabled: enabled === true };
}
