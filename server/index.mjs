// iGPU Draw 服务入口：创建 HTTP 服务、分发请求、在启动时拉起兜底后端。
//
// 请求处理只有三个出口：指标、API 与静态资源；异常统一转换为 JSON 错误。

import http from "node:http";
import { handleApi } from "./api/index.mjs";
import { ensure as ensureSdCpp, paths as sdPaths } from "./backends/sd-cpp.mjs";
import { stopAll } from "./backends/index.mjs";
import { restoreVigenflowLoras } from "./backends/vigenflow-loras.mjs";
import { isTrustedMutation, replyJson, serveStatic } from "./http.mjs";
import { collectMetrics, readCpu } from "./metrics.mjs";
import { PORT, PUBLIC_DIR } from "./paths.mjs";

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  try {
    if (url.pathname === "/metrics") {
      replyJson(response, 200, await collectMetrics());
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
    replyJson(response, 500, { error: error.message });
  }
});

server.on("error", (error) => {
  console.error(`无法监听 127.0.0.1:${PORT}，错误信息：${error.message}`);
  console.error("可以设置环境变量 PORT 指定其他端口。");
  process.exit(1);
});

await restoreVigenflowLoras().catch((error) => {
  console.error(`恢复 VigenFlow LoRA 注册失败：${error.message}`);
});

server.listen(PORT, "127.0.0.1", () => {
  readCpu();
  console.log(`iGPU Draw 已启动：http://127.0.0.1:${PORT}`);
  console.log(`生成后端：${sdPaths().executable}`);
  console.log(`模型目录：${sdPaths().modelDir}`);
  ensureSdCpp()
    .then((port) => {
      console.log(`sd-server 就绪，端口 ${port}`);
    })
    .catch((error) => {
      console.error(`sd-server 启动失败：${error.message}`);
    });
});

process.on("exit", stopAll);