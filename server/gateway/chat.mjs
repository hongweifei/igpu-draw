// 对外聊天网关：OpenAI Chat Completions 结构转为统一上游请求。

import { onlineModel } from "../models/online.mjs";
import { chatCompletion, openChatStream } from "./upstream/index.mjs";
import { GatewayError } from "./resolve.mjs";

const ROLES = new Set(["system", "user", "assistant", "tool"]);

function validateMessages(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new GatewayError(400, "messages 需要是非空数组");
  }
  const messages = [];
  for (const item of value.slice(0, 200)) {
    if (item === null || typeof item !== "object" || !ROLES.has(item.role)) {
      throw new GatewayError(400, "messages 中存在无效角色");
    }
    if (typeof item.content !== "string" && !Array.isArray(item.content) && item.content !== null && item.content !== undefined) {
      throw new GatewayError(400, "message.content 需要是字符串或内容数组");
    }
    messages.push(item);
  }
  return messages;
}

function mediaKinds(messages) {
  const kinds = new Set();
  for (const message of messages) {
    if (!Array.isArray(message.content)) {
      continue;
    }
    for (const part of message.content) {
      if (part?.type === "image_url") {
        kinds.add("image");
      } else if (part?.type === "video_url") {
        kinds.add("video");
      }
    }
  }
  return kinds;
}

function requestFromBody(body) {
  if (body === null || typeof body !== "object") {
    throw new GatewayError(400, "请求体需要是 JSON 对象");
  }
  if (Number(body.n ?? 1) !== 1) {
    throw new GatewayError(400, "聊天接口每次只接受一个候选");
  }
  const messages = validateMessages(body.messages);
  return {
    messages,
    tools: Array.isArray(body.tools) ? body.tools : [],
    toolChoice: body.tool_choice ?? "auto",
    temperature: Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.7,
    maxTokens: Math.max(1, Math.min(200000, Math.round(Number(body.max_completion_tokens ?? body.max_tokens ?? 2000) || 2000))),
    stream: body.stream === true,
  };
}

function resolvedTarget(target, messages) {
  if (target.kind !== "online") {
    throw new GatewayError(400, `路由 ${target.id} 的文本目标需要是在线模型`);
  }
  const resolved = onlineModel(target.id);
  if (resolved === null) {
    throw new GatewayError(404, `在线模型不存在：${target.id}`);
  }
  if (!resolved.model.input.includes("text") || !resolved.model.output.includes("text")) {
    throw new GatewayError(400, `在线模型 ${resolved.model.label} 需要文本输入与文本输出能力`);
  }
  for (const kind of mediaKinds(messages)) {
    if (!resolved.model.input.includes(kind)) {
      throw new GatewayError(400, `在线模型 ${resolved.model.label} 不接受${kind === "image" ? "图片" : "视频"}输入`);
    }
  }
  return resolved;
}

export async function routeChat(route, body) {
  const request = requestFromBody(body);
  const errors = [];
  for (const target of route.targets) {
    try {
      const resolved = resolvedTarget(target, request.messages);
      const result = await chatCompletion(resolved.provider, resolved.model, request);
      return { result, target };
    } catch (error) {
      if (route.targets.length === 1) {
        throw error;
      }
      errors.push(`${target.id}：${error.message}`);
    }
  }
  throw new GatewayError(502, `所有文本目标均失败：${errors.join("；")}`, "upstream_error");
}

export async function openRouteChat(route, body, { signal = null } = {}) {
  const request = { ...requestFromBody(body), signal };
  const errors = [];
  for (const target of route.targets) {
    try {
      const resolved = resolvedTarget(target, request.messages);
      const stream = await openChatStream(resolved.provider, resolved.model, request);
      return { stream, target, request };
    } catch (error) {
      if (route.targets.length === 1) {
        throw error;
      }
      errors.push(`${target.id}：${error.message}`);
    }
  }
  throw new GatewayError(502, `所有文本目标均失败：${errors.join("；")}`, "upstream_error");
}
