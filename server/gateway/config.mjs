// 网关配置：对外路由、目标回退顺序与启停状态。
//
// 路由标识就是 OpenAI 请求里的 model；目标按顺序尝试，前面的目标失败后
// 继续下一个。供应商、模型与本地预设仍由各自配置管理，这里只保存引用。

import { readDocument, writeDocument } from "../core/documents.mjs";
import { currentScope } from "../core/scopes.mjs";
import { allPresets, findPreset } from "../models/catalog.mjs";
import { onlineModel, onlineModelsView } from "../models/online.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { gatewayKeys } from "./keys.mjs";

const DOCUMENT_KIND = "gateway";
const DOCUMENT_NAME = "config";
const MODALITIES = ["text", "image", "video"];
const TARGET_KINDS = ["online", "local"];
const MAX_ROUTES = 200;
const MAX_TARGETS = 8;
const ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;

function cleanText(value, maximum) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function cleanId(value, label) {
  const id = cleanText(value, 120);
  if (!ROUTE_ID.test(id)) {
    throw new Error(`${label}只能包含字母、数字、点、下划线、冒号、斜线与短横线`);
  }
  return id;
}

function cleanModalities(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`路由${label}必须是数组`);
  }
  const selected = new Set(value.filter((item) => MODALITIES.includes(item)));
  if (selected.size === 0) {
    throw new Error(`路由${label}至少选择一种类型`);
  }
  return MODALITIES.filter((item) => selected.has(item));
}

function cleanTarget(item, { validate = false } = {}) {
  if (item === null || typeof item !== "object") {
    throw new Error("路由目标不合法");
  }
  const kind = TARGET_KINDS.includes(item.kind) ? item.kind : "";
  if (kind === "") {
    throw new Error("路由目标需要选择在线模型或本地模型");
  }
  const id = cleanId(item.id, "目标标识");
  if (validate && kind === "online" && onlineModel(id) === null) {
    throw new Error(`在线模型 ${id} 不存在`);
  }
  if (validate && kind === "local") {
    const preset = findPreset(id);
    if (preset === null) {
      throw new Error(`本地模型 ${id} 不存在`);
    }
    if (preset.channel === "online") {
      throw new Error(`本地目标不能使用在线模型 ${id}`);
    }
  }
  return { kind, id, label: cleanText(item.label, 120) };
}

function cleanRoute(item, options) {
  if (item === null || typeof item !== "object") {
    throw new Error("路由配置不合法");
  }
  const id = cleanId(item.id, "路由标识");
  const targets = Array.isArray(item.targets)
    ? item.targets.slice(0, MAX_TARGETS).map((target) => cleanTarget(target, options))
    : [];
  if (targets.length === 0) {
    throw new Error(`路由 ${id} 至少需要一个目标`);
  }
  return {
    id,
    label: cleanText(item.label, 120) || id,
    enabled: item.enabled !== false,
    input: cleanModalities(item.input, "输入"),
    output: cleanModalities(item.output, "输出"),
    targets,
  };
}

function normalize(raw, options = {}) {
  if (raw === null || typeof raw !== "object") {
    throw new Error("网关配置必须是对象");
  }
  const routes = Array.isArray(raw.routes)
    ? raw.routes.slice(0, MAX_ROUTES).map((route) => cleanRoute(route, options))
    : [];
  const ids = new Set();
  for (const route of routes) {
    if (ids.has(route.id)) {
      throw new Error(`路由标识不能重复：${route.id}`);
    }
    ids.add(route.id);
  }
  return {
    enabled: raw.enabled === true,
    routes,
  };
}

export function gatewayConfig(scope = currentScope()) {
  const saved = readDocument(DOCUMENT_KIND, DOCUMENT_NAME, scope);
  return saved === null ? { enabled: false, routes: [] } : normalize(saved);
}

async function targetOptions() {
  const online = onlineModelsView().models.map((model) => ({
    kind: "online",
    id: model.id,
    label: `${model.label}（${model.providerName}）`,
    input: model.input,
    output: model.output,
  }));
  const ready = await withReadiness({ presets: allPresets() });
  const local = ready.presets
    .filter((preset) => preset.channel !== "online" && preset.usable === true)
    .map((preset) => ({
      kind: "local",
      id: preset.id,
      label: preset.label,
      input: preset.channel === "openvino" || preset.channel === "ryzenai"
        ? ["text"]
        : ["text", "image"],
      output: ["image"],
    }));
  return { online, local };
}

export async function gatewayView(scope = currentScope()) {
  const config = gatewayConfig(scope);
  return {
    enabled: config.enabled,
    routes: config.routes,
    keys: gatewayKeys(scope),
    targets: await targetOptions(),
  };
}

export async function saveGateway(body, scope = currentScope()) {
  const config = normalize(body, { validate: true });
  const ready = await withReadiness({ presets: allPresets() });
  const usable = new Set(ready.presets.filter((preset) => preset.usable === true).map((preset) => preset.id));
  for (const route of config.routes) {
    for (const target of route.targets) {
      if (target.kind === "local" && !usable.has(target.id)) {
        throw new Error(`本地模型 ${target.id} 尚未下载或引擎不可用`);
      }
    }
  }
  await writeDocument(DOCUMENT_KIND, DOCUMENT_NAME, config);
  return gatewayView(scope);
}
