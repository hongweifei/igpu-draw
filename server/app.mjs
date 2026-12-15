// iGPU Draw 服务入口：创建 HTTP 服务、分发请求并汇总中途启动的后端。
//
// 请求处理只有三个出口：指标、API 与静态资源；异常统一转换为 JSON 错误。

import http from "node:http";
import { handleApi } from "./api/index.mjs";
import { stopAll } from "./backends/index.mjs";
import { restoreVigenflowLoras } from "./backends/vigenflow-loras.mjs";
import { installSystemCAs } from "./core/certificates.mjs";
import { scopeFromRequest } from "./core/auth.mjs";
import { bearerToken, isTrustedMutation, replyJson, serveStatic } from "./core/http.mjs";
import { handleGateway } from "./gateway/http.mjs";
import { scopeFromGatewayKey } from "./gateway/keys.mjs";
import { handleMcp } from "./mcp/http.mjs";
import { collectMetrics, readCpu } from "./core/metrics.mjs";
import { loadDirectorySettings } from "./core/directories.mjs";
import { activeNodeId } from "./nodes/active.mjs";
import { fetchNodeMetrics } from "./nodes/client.mjs";
import { startNodeLinkClient } from "./nodes/link-client.mjs";
import { requireEnabledNode } from "./nodes/registry.mjs";
import { HOST, LORA_DIRS, MODEL_DIRS, PORT, PUBLIC_DIR } from "./core/paths.mjs";

loadDirectorySettings();
installSystemCAs();

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  try {
    if (url.pathname === "/mcp") {
      await handleMcp(request, response);
      return;
    }

    if (url.pathname === "/metrics") {
      let scope = scopeFromRequest(request);
      if (scope === null) {
        const token = bearerToken(request);
        scope = token === "" ? null : scopeFromGatewayKey(token);
      }
      if (scope === null) {
        replyJson(response, 401, { error: "请先登录" });
        return;
      }
      const active = activeNodeId(scope);
      const metrics = active === "local"
        ? await collectMetrics()
        : await fetchNodeMetrics(requireEnabledNode(active));
      replyJson(response, 200, metrics);
      return;
    }

    if (url.pathname === "/v1" || url.pathname.startsWith("/v1/")) {
      await handleGateway(request, response, url);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      if (!["GET", "HEAD"].includes(request.method) && !isTrustedMutation(request, PORT)) {
        replyJson(response, 403, { error: "请求来源不受信任" });
        return;
      }
      if (!(await handleApi(request, response, url))) {
        replyJson(response, 404, { error: "未知接口" });
      }
      return;
    }

    await serveStatic(PUBLIC_DIR, url.pathname, response);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    replyJson(response, error.status ?? 500, { error: error.message });
  }
});

server.on("error", (error) => {
  console.error(`无法监听 ${HOST}:${PORT}，错误信息：${error.message}`);
  console.error("可以设置环境变量 PORT 指定其他端口。");
  process.exit(1);
});

await restoreVigenflowLoras().catch((error) => {
  console.error(`恢复 VigenFlow LoRA 注册失败：${error.message}`);
});

server.listen(PORT, HOST, () => {
  readCpu();
  const wildcard = HOST === "0.0.0.0" || HOST === "::";
  const address = wildcard ? "127.0.0.1" : (HOST.includes(":") ? `[${HOST}]` : HOST);
  console.log(`iGPU Draw 已启动：http://${address}:${PORT}`);
  if (wildcard) {
    console.log(`监听地址：${HOST}:${PORT}，局域网可通过本机地址访问`);
  }
  console.log(`模型目录：${MODEL_DIRS.join("，")}`);
  console.log(`LoRA 目录：${LORA_DIRS.join("，")}`);
});

const nodeLinkClient = startNodeLinkClient();

process.on("exit", () => {
  nodeLinkClient?.stop();
  stopAll();
});