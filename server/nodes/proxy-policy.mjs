// 节点代理路径策略：协调端与节点端共用同一份白名单，拒绝未知路径。
//
// 当前节点的机器资源与共享模型/工作流跟随节点代理；内容库结果、账号治理、
// 网关令牌与在线模型配置仍由协调端处理。精确的 /api/loras 保持预设感知逻辑，
// SSE 路由不在白名单内。

const EXACT_PATHS = new Set(["/api/status", "/api/unload"]);
const GROUP_PREFIXES = [
  "/api/models",
  "/api/engines",
  "/api/directories",
  "/api/downloads",
  "/api/runtime",
  "/api/workflows",
];

export function isNodeProxyPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) {
    return false;
  }
  if (EXACT_PATHS.has(pathname)) {
    return true;
  }
  if (pathname === "/api/loras") {
    return false;
  }
  if (pathname.startsWith("/api/loras/")) {
    return true;
  }
  return GROUP_PREFIXES.some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}

// 这些管理写操作成功后需要刷新当前节点缓存目录。
export function refreshesNodeCatalog(method, pathname) {
  if (method === "GET" || method === "HEAD") {
    return false;
  }
  return ["/api/models", "/api/engines", "/api/directories", "/api/runtime", "/api/workflows"].some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}
