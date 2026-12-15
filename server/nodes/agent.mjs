// 节点代理服务：直连 HTTP 接口与链路客户端共用同一套请求执行逻辑。
//
// 调用方负责设置账号范围；作业始终以 persist:false 执行，媒体留在作业里
// 交给协调者保存。路径、查询参数与请求体保持节点 HTTP 接口的语义。

import { HttpError } from "../core/http.mjs";
import { cancelJob, jobView } from "../generation/jobs.mjs";
import { submit } from "../generation/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { localNodeInfo, localProvider } from "./providers.mjs";

function localPreset(id) {
  if (typeof id !== "string" || id.trim() === "") {
    throw new HttpError(400, "缺少模型标识");
  }
  let preset;
  try {
    preset = findPreset(id.trim());
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  if (preset.nodeId !== "local" || preset.nodeLocal === false) {
    throw new HttpError(400, "节点只能运行本机预设");
  }
  if (preset.channel === "online") {
    throw new HttpError(400, "节点不能运行在线模型");
  }
  return preset;
}

function loraOptions(searchParams) {
  return {
    offset: searchParams.get("offset") ?? "0",
    limit: searchParams.get("limit") ?? "100",
    q: searchParams.get("q") ?? "",
    selected: searchParams.getAll("selected"),
    refresh: searchParams.get("refresh") === "1",
  };
}

export async function nodeAgentRequest(method, pathname, searchParams = new URLSearchParams(), body = null) {
  if (method === "GET" && pathname === "/api/node/info") {
    return localNodeInfo();
  }
  if (method === "POST" && pathname === "/api/node/jobs") {
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new HttpError(400, "请求参数格式不正确");
    }
    const preset = localPreset(body.preset);
    const options = body.options;
    if (options === null || typeof options !== "object" || Array.isArray(options)) {
      throw new HttpError(400, "options 需要是对象");
    }
    try {
      return submit(preset, options, { persist: false });
    } catch (error) {
      throw new HttpError(error.status ?? 400, error.message);
    }
  }
  const jobMatch = /^\/api\/node\/jobs\/([^/]+)$/.exec(pathname);
  if (method === "GET" && jobMatch !== null) {
    try {
      return jobView(jobMatch[1], searchParams.get("preview"));
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }
  const cancelMatch = /^\/api\/node\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (method === "POST" && cancelMatch !== null) {
    try {
      return await cancelJob(cancelMatch[1]);
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }
  if (method === "GET" && pathname === "/api/node/loras") {
    const preset = localPreset(searchParams.get("preset") ?? "");
    return localProvider.loras(preset, loraOptions(searchParams), {
      model: searchParams.get("model") ?? "",
    });
  }
  throw new HttpError(404, "未知节点接口");
}
