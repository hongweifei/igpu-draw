// 助手工具注册表：统一生成协议 schema、校验参数并分发执行。
//
// 工具分为两类：
// - 服务端信息工具（info/*）：在助手工具循环内立即执行，结构化结果回传给模型；
// - 客户端动作工具（actions/*）：模型只负责选择与填参，最终放进 SSE done，
//   由前端校验实时状态后按顺序执行。

import { readTool } from "./info/read.mjs";
import { webTools } from "./info/web.mjs";
import { librarySearchTool } from "./info/library.mjs";
import { drawTools } from "./actions/draw.mjs";
import { settingsTools } from "./actions/settings.mjs";
import { loraTools } from "./actions/loras.mjs";
import { referenceTools } from "./actions/references.mjs";
import { libraryActionTools } from "./actions/library.mjs";
import { navigationTools } from "./actions/navigation.mjs";
import { parseArguments, validateArguments } from "./validate.mjs";

export const MAX_CLIENT_ACTIONS = 12;

const INFO_TOOL_LIST = [readTool, ...webTools, librarySearchTool];
const CLIENT_TOOL_LIST = [
  ...drawTools,
  ...settingsTools,
  ...loraTools,
  ...referenceTools,
  ...libraryActionTools,
  ...navigationTools,
];

const INFO_TOOLS = new Map(INFO_TOOL_LIST.map((tool) => [tool.name, tool]));
const CLIENT_TOOLS = new Map(CLIENT_TOOL_LIST.map((tool) => [tool.name, tool]));

function toolSchema(tool) {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

function infoToolEnabled(tool, { webEnabled, readEnabled }) {
  if (tool.name === "read") {
    return readEnabled;
  }
  if (tool.name === "web_search" || tool.name === "fetch_url") {
    return webEnabled;
  }
  return true;
}

export function allTools(webEnabled, readEnabled = true) {
  return [
    ...INFO_TOOL_LIST.filter((tool) => infoToolEnabled(tool, { webEnabled, readEnabled })),
    ...CLIENT_TOOL_LIST,
  ].map(toolSchema);
}

export function isServerTool(name, { webEnabled, readEnabled }) {
  const tool = INFO_TOOLS.get(name);
  return tool !== undefined && infoToolEnabled(tool, { webEnabled, readEnabled });
}

export function collectToolPart(parts, call) {
  const index = Number.isInteger(call.index) ? call.index : 0;
  const existing = parts.get(index) ?? {
    index,
    id: "",
    name: "",
    arguments: "",
  };
  if (typeof call.id === "string" && call.id !== "") {
    existing.id = call.id;
  }
  const name = call.function?.name;
  if (typeof name === "string" && name !== "") {
    existing.name = name;
  }
  const args = call.function?.arguments;
  if (typeof args === "string" && args !== "") {
    existing.arguments += args;
  }
  parts.set(index, existing);
}

export function rawToolCalls(parts) {
  return [...parts.values()]
    .sort((left, right) => left.index - right.index)
    .filter((part) => /^[A-Za-z0-9_-]{1,64}$/.test(part.name))
    .map((part, index) => ({
      id: part.id === "" ? `call_${Date.now()}_${index}` : part.id,
      name: part.name,
      arguments: part.arguments,
    }));
}

export function toolContentLimit(model) {
  const contextWindow = Number(model.contextWindow) || 32768;
  return Math.max(1800, Math.min(8000, Math.floor(contextWindow * 0.22)));
}

function errorStep(tool, message) {
  if (tool?.event === "web") {
    return { type: "error", name: tool.name, error: message };
  }
  return { type: tool?.event ?? "error", name: tool?.name ?? "", error: message };
}

// 校验并执行服务端信息工具；参数错误也作为结构化结果回传给模型。
export async function executeServerTool(call, sendEvent, model) {
  const tool = INFO_TOOLS.get(call.name);
  if (tool === undefined) {
    const message = `不支持的服务端工具：${call.name}`;
    return { step: { type: "error", error: message }, payload: { error: message } };
  }
  const parsed = parseArguments(call);
  if (!parsed.ok) {
    sendEvent(tool.event, { phase: "error", name: call.name, message: parsed.error });
    return { step: errorStep(tool, parsed.error), payload: { error: parsed.error } };
  }
  const validated = validateArguments(tool.parameters, parsed.value);
  if (!validated.ok) {
    sendEvent(tool.event, { phase: "error", name: call.name, message: validated.error });
    return { step: errorStep(tool, validated.error), payload: { error: validated.error } };
  }
  return tool.execute(validated.value, {
    sendEvent,
    model,
    contentLimit: toolContentLimit(model),
  });
}

// 把模型原始调用整理为前端动作；参数不合法的动作保留错误信息，由前端明确展示。
export function collectClientActions(rawCalls) {
  const actions = [];
  for (const call of rawCalls) {
    const tool = CLIENT_TOOLS.get(call.name);
    if (tool === undefined) {
      const label = INFO_TOOLS.has(call.name) ? "工具当前不可用" : "未知操作";
      actions.push({
        id: call.id,
        name: call.name,
        label,
        arguments: {},
        error: INFO_TOOLS.has(call.name)
          ? `工具 ${call.name} 在当前设置下不可用`
          : `不支持的操作：${call.name}`,
      });
      continue;
    }
    const parsed = parseArguments(call);
    if (!parsed.ok) {
      actions.push({
        id: call.id,
        name: call.name,
        label: tool.label,
        arguments: {},
        error: parsed.error,
      });
      continue;
    }
    const validated = validateArguments(tool.parameters, parsed.value);
    if (!validated.ok) {
      actions.push({
        id: call.id,
        name: call.name,
        label: tool.label,
        arguments: parsed.value,
        error: validated.error,
      });
      continue;
    }
    actions.push({
      id: call.id,
      name: call.name,
      label: tool.label,
      arguments: validated.value,
    });
  }
  return actions;
}

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = stableValue(value[key]);
    }
    return sorted;
  }
  return value;
}

export function actionSignature(action) {
  return `${action.name}:${JSON.stringify(stableValue(action.arguments ?? {}))}`;
}

// 合并跨轮次排队的动作；完全相同的动作只执行一次，总量有上限。
export function mergeActions(existing, incoming) {
  const seen = new Set(existing.map(actionSignature));
  const merged = [...existing];
  for (const action of incoming) {
    const signature = actionSignature(action);
    if (seen.has(signature)) {
      continue;
    }
    seen.add(signature);
    merged.push(action);
  }
  if (merged.length <= MAX_CLIENT_ACTIONS) {
    return merged;
  }
  const limited = merged.slice(0, MAX_CLIENT_ACTIONS);
  limited.push({
    id: `limit_${Date.now()}`,
    name: "invalid",
    label: "操作数量超限",
    arguments: {},
    error: `一次最多执行 ${MAX_CLIENT_ACTIONS} 个操作，其余操作未执行，请拆分请求`,
  });
  return limited;
}
