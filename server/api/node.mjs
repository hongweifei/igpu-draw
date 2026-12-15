// 节点代理接口：每个 iGPU Draw 都可作为其他实例的远程计算节点。
//
// 路由对外公开但在处理函数内用网关密钥鉴权；作业、进度与 LoRA 清单都按
// 密钥所属账号的范围执行。节点只运行本机节点预设，不转链其他远程节点。

import { HttpError, bearerToken } from "../core/http.mjs";
import { withScope } from "../core/scopes.mjs";
import { cancelJob, jobView } from "../generation/jobs.mjs";
import { submit } from "../generation/index.mjs";
import { scopeFromGatewayKey } from "../gateway/keys.mjs";
import { findPreset } from "../models/catalog.mjs";
import { localNodeInfo, localProvider } from "../nodes/providers.mjs";
import { get, post, postJson } from "./define.mjs";

const PUBLIC = { public: true };

async function withNodeScope(request, operation) {
  const token = bearerToken(request);
  if (token === "") {
    throw new HttpError(401, "缺少网关密钥");
  }
  const scope = scopeFromGatewayKey(token);
  if (scope === null) {
    throw new HttpError(401, "网关密钥无效");
  }
  return withScope(scope, operation);
}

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

export const routes = [
  get(/^\/api\/node\/info$/, (match, request) => withNodeScope(request, () => localNodeInfo()), PUBLIC),
  postJson(/^\/api\/node\/jobs$/, (body, { request }) => withNodeScope(request, async () => {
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
  }), PUBLIC),
  get(/^\/api\/node\/jobs\/([^/]+)$/, (match, request, url) => withNodeScope(request, () => {
    try {
      return jobView(match[1], url.searchParams.get("preview"));
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }), PUBLIC),
  post(/^\/api\/node\/jobs\/([^/]+)\/cancel$/, (match, request) => withNodeScope(request, async () => {
    try {
      return await cancelJob(match[1]);
    } catch (error) {
      throw new HttpError(error.status ?? 404, error.message);
    }
  }), PUBLIC),
  get(/^\/api\/node\/loras$/, (match, request, url) => withNodeScope(request, async () => {
    const preset = localPreset(url.searchParams.get("preset") ?? "");
    return localProvider.loras(preset, {
      offset: url.searchParams.get("offset") ?? "0",
      limit: url.searchParams.get("limit") ?? "100",
      q: url.searchParams.get("q") ?? "",
      selected: url.searchParams.getAll("selected"),
      refresh: url.searchParams.get("refresh") === "1",
    }, { model: url.searchParams.get("model") ?? "" });
  }), PUBLIC),
];
