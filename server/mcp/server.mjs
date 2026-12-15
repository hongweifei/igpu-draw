// MCP 核心：JSON-RPC 初始化、能力声明、工具列表与工具调用。

import { readFileSync } from "node:fs";
import { TOOLS, callTool } from "./tools.mjs";

const PACKAGE = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const SERVER_INFO = { name: "igpu-draw", version: PACKAGE.version ?? "0.1.0" };
const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const LATEST_VERSION = SUPPORTED_VERSIONS[0];

const INSTRUCTIONS = [
  "iGPU Draw 提供本机节点、远程节点与在线模型的图片生成。先调用 list_models 查看可用模型与标识。",
  "生成图片使用 generate_image；参考图编辑使用 edit_image；视频使用 generate_video。",
  "generate_image 与 edit_image 支持 loras 数组，项目为 LoRA 文件相对路径、强度与可选触发词。",
  "生成结果会保存到当前账号的内容库，并可用 list_results 与 get_result 查询。",
].join("\n");

export class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function errorResponse(id, error) {
  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code: error.code ?? -32603, message: error.message },
  };
}

function resultResponse(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function initializeResult(params) {
  const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
  const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : LATEST_VERSION;
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS,
  };
}

async function dispatch(scope, message) {
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    throw new RpcError(-32600, "请求需要是 JSON-RPC 对象");
  }
  const { id, method } = message;
  if (message.jsonrpc !== "2.0" || typeof method !== "string") {
    throw new RpcError(-32600, "JSON-RPC 请求不合法");
  }
  if (method === "initialize") {
    return resultResponse(id, initializeResult(message.params));
  }
  if (method === "ping") {
    return resultResponse(id, {});
  }
  if (method === "tools/list") {
    return resultResponse(id, { tools: TOOLS });
  }
  if (method === "tools/call") {
    const params = message.params;
    if (params === null || typeof params !== "object" || typeof params.name !== "string") {
      throw new RpcError(-32602, "tools/call 缺少工具名称");
    }
    try {
      const result = await callTool(scope, params.name, params.arguments ?? {});
      return resultResponse(id, { ...result, isError: false });
    } catch (error) {
      return resultResponse(id, {
        content: [{ type: "text", text: error.message }],
        isError: true,
      });
    }
  }
  if (method.startsWith("notifications/")) {
    return null;
  }
  throw new RpcError(-32601, `未知方法：${method}`);
}

export async function handleRpc(scope, payload) {
  if (Array.isArray(payload)) {
    const responses = [];
    for (const message of payload) {
      const response = await handleRpc(scope, message);
      if (response !== null) {
        responses.push(response);
      }
    }
    return responses.length === 0 ? null : responses;
  }
  const object = payload !== null && typeof payload === "object" && !Array.isArray(payload);
  const id = object ? payload.id : null;
  const notification = object && !Object.hasOwn(payload, "id");
  try {
    return await dispatch(scope, payload);
  } catch (error) {
    if (notification) {
      return null;
    }
    return errorResponse(id, error);
  }
}
