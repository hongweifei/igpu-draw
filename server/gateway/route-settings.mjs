// 网关路由开关：账号级个人开关与管理级全局开关。
//
// 路由本身继续自动生成；这里只保存哪些路由暂时不可用，避免改动在线模型
// 或节点预设配置。个人开关保存在账号文档中，全局开关保存在本机设置中。
// 一条路由只有同时通过全局与个人开关才会对外提供。

import { deleteDocument, readDocument, writeDocument } from "../core/documents.mjs";
import {
  deleteMachineSetting,
  readMachineSetting,
  writeMachineSetting,
} from "../core/machine-settings.mjs";
import { currentScope } from "../core/scopes.mjs";

const KIND = "gateway-routes";
const NAME = "disabled";
const GLOBAL_KEY = "gateway-routes";

function routeId(value) {
  const id = typeof value === "string" ? value.trim() : "";
  if (id === "" || id.length > 240) {
    throw new Error("网关路由标识无效");
  }
  return id;
}

function disabledSet(value, label) {
  if (value === null) {
    return new Set();
  }
  if (!Array.isArray(value)) {
    throw new Error(`${label}格式不正确`);
  }
  return new Set(value.filter((item) => typeof item === "string" && item !== ""));
}

export function disabledGatewayRoutes(scope = currentScope()) {
  return disabledSet(readDocument(KIND, NAME, scope), "网关路由开关设置");
}

export function globalDisabledGatewayRoutes() {
  const value = readMachineSetting(GLOBAL_KEY, null);
  if (value === null) {
    return new Set();
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("全局网关路由开关设置格式不正确");
  }
  return disabledSet(value.disabled, "全局网关路由开关设置");
}

export function setGatewayRouteEnabled(id, enabled, scope = currentScope()) {
  const routeIdValue = routeId(id);
  if (enabled === true && globalDisabledGatewayRoutes().has(routeIdValue)) {
    throw new Error("该路由尚未由管理员开放");
  }
  const disabled = disabledGatewayRoutes(scope);
  if (enabled) {
    disabled.delete(routeIdValue);
  } else {
    disabled.add(routeIdValue);
  }
  if (disabled.size === 0) {
    deleteDocument(KIND, NAME, scope);
  } else {
    writeDocument(KIND, NAME, [...disabled], { scope });
  }
  return { id: routeIdValue, enabled: enabled === true };
}

export function setGatewayGlobalRouteEnabled(id, enabled) {
  const routeIdValue = routeId(id);
  const disabled = globalDisabledGatewayRoutes();
  if (enabled) {
    disabled.delete(routeIdValue);
  } else {
    disabled.add(routeIdValue);
  }
  if (disabled.size === 0) {
    deleteMachineSetting(GLOBAL_KEY);
  } else {
    writeMachineSetting(GLOBAL_KEY, { disabled: [...disabled] });
  }
  return {
    id: routeIdValue,
    enabled: enabled === true,
    userEnabled: !disabledGatewayRoutes().has(routeIdValue),
  };
}
