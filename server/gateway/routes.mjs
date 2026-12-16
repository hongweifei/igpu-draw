// 网关自动路由：每个在线模型与每个可直接运行的节点预设都是一条路由。
//
// 在线模型使用 online/<供应商>/<模型名称>；本机与远程节点统一使用
// node/<节点标识>/<通道标识>/<模型名称>，本机节点标识固定为 local。
// 重复标识追加数字后缀。网关始终启用，但每条路由可以按账号关闭；关闭的
// 路由不出现在对外模型清单和请求解析中。

import { currentScope, withScope } from "../core/scopes.mjs";
import { allPresets, presetLoraLimit, presetReferenceLimit } from "../models/catalog.mjs";
import { onlineModelsView } from "../models/online.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { gatewayKeys } from "./keys.mjs";
import { activeNodeMeta, availableNodesView } from "../nodes/active.mjs";
import { gatewayNodeStats, gatewayRouteStats } from "./stats.mjs";
import { disabledGatewayRoutes, globalDisabledGatewayRoutes } from "./route-settings.mjs";
import { refreshStaleNodes } from "../nodes/catalog-cache.mjs";

const CHANNEL_KEYS = {
  npu: "vigenflow",
  "sd-cpp": "sd-cpp",
  thenoise: "thenoise",
  comfyui: "comfyui",
  openvino: "openvino",
  ryzenai: "ryzenai",
};

const CHANNEL_NAMES = {
  npu: "VigenFlow",
  ryzenai: "Ryzen AI",
  thenoise: "TheNoise",
  comfyui: "ComfyUI",
  "sd-cpp": "stable-diffusion.cpp",
  openvino: "OpenVINO",
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slug(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
}

function localName(preset) {
  const channel = CHANNEL_NAMES[preset.channel];
  const raw = preset.nodeLocal === false
    ? String(preset.remote?.label ?? preset.label ?? "")
    : String(preset.label ?? "");
  const label = channel === undefined
    ? raw
    : raw.replace(new RegExp(`\\s*[（(]${escapeRegExp(channel)}[）)]\\s*$`), "");
  const fallback = preset.nodeLocal === false
    ? slug(preset.nodePresetId ?? preset.remote?.presetId ?? "")
    : "";
  return slug(label) || fallback || slug(preset.id) || "model";
}

function onlineName(model) {
  const name = slug(model.name);
  if (name !== "" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name)) {
    return name;
  }
  return slug(model.label) || name || "model";
}

function onlineRoute(model) {
  const provider = slug(model.providerName) || "provider";
  return {
    id: `online/${provider}/${onlineName(model)}`,
    providerName: model.providerName,
    label: model.label,
    input: model.input,
    output: model.output,
    loraLimit: 0,
    targets: [{ kind: "online", id: model.id, label: `${model.label}（${model.providerName}）` }],
  };
}

function nodeRoute(preset) {
  const input = ["text"];
  if (presetReferenceLimit(preset) > 0) {
    input.push("image");
  }
  const channel = CHANNEL_KEYS[preset.channel] ?? preset.channel;
  const nodeId = preset.nodeId ?? "local";
  const nodeName = preset.nodeName ?? (nodeId === "local" ? "本机" : "");
  return {
    id: `node/${nodeId}/${channel}/${localName(preset)}`,
    label: preset.label,
    input,
    output: ["image"],
    loraLimit: presetLoraLimit(preset),
    targets: [{
      kind: "node",
      nodeId,
      nodeName,
      id: preset.id,
      label: preset.label,
    }],
  };
}

async function buildAutoRoutes() {
  await refreshStaleNodes();
  const routes = [];
  const used = new Set();
  const disabled = disabledGatewayRoutes();
  const globalDisabled = globalDisabledGatewayRoutes();
  for (const model of onlineModelsView().models) {
    const route = onlineRoute(model);
    let id = route.id;
    let suffix = 2;
    while (used.has(id)) {
      id = `${route.id}-${suffix}`;
      suffix += 1;
    }
    used.add(id);
    routes.push({
      ...route,
      id,
      globalEnabled: !globalDisabled.has(id),
      userEnabled: !disabled.has(id),
      enabled: !disabled.has(id) && !globalDisabled.has(id),
    });
  }
  const ready = await withReadiness({ presets: allPresets() });
  const localPresets = ready.presets.filter((preset) => preset.channel !== "online" && preset.usable === true);
  for (const preset of localPresets) {
    const route = nodeRoute(preset);
    let id = route.id;
    let suffix = 2;
    while (used.has(id)) {
      id = `${route.id}-${suffix}`;
      suffix += 1;
    }
    used.add(id);
    routes.push({
      ...route,
      id,
      globalEnabled: !globalDisabled.has(id),
      userEnabled: !disabled.has(id),
      enabled: !disabled.has(id) && !globalDisabled.has(id),
    });
  }
  return routes;
}

// 对外路由只返回启用的条目；管理页需要看到全部条目及其开关。
export function autoRoutes(scope = currentScope()) {
  return withScope(scope, async () => (await buildAutoRoutes()).filter((route) => route.enabled));
}

function allAutoRoutes(scope = currentScope()) {
  return withScope(scope, () => buildAutoRoutes());
}

export function gatewayModelView(route) {
  const target = route.targets[0];
  return {
    id: route.id,
    object: "model",
    created: 0,
    owned_by: "igpu-draw",
    label: route.label,
    target: target.kind,
    nodeId: target.nodeId ?? null,
    nodeName: target.nodeName ?? null,
    nodeLocal: target.kind === "node" ? target.nodeId === "local" : false,
    provider: route.providerName ?? "",
    input: route.input,
    output: route.output,
    loraLimit: route.loraLimit,
    globalEnabled: route.globalEnabled !== false,
    userEnabled: route.userEnabled !== false,
    enabled: route.enabled !== false,
  };
}

export async function gatewayView(scope = currentScope()) {
  const routes = await allAutoRoutes(scope);
  const stats = gatewayRouteStats(scope);
  const nodes = new Map(availableNodesView(scope).nodes.map((node) => [node.id, node.name]));
  return {
    keys: gatewayKeys(scope),
    activeNode: activeNodeMeta(scope),
    nodeStats: gatewayNodeStats(scope).map((stat) => ({
      ...stat,
      nodeName: nodes.get(stat.nodeId) ?? (stat.nodeId === "" ? "在线模型" : stat.nodeId),
    })),
    models: routes.map((route) => ({
      ...gatewayModelView(route),
      stats: stats[route.id] ?? null,
    })),
  };
}
