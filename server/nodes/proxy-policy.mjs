// 节点代理路径策略：协调端与节点端共用同一份白名单，拒绝未知路径。
//
// 只代理本机模型/引擎/目录/下载/工作流与 LoRA 管理子路径；精确的 /api/loras
// 保持协调端预设感知逻辑。SSE/流式路由不在白名单内。

const EXACT_PATHS = new Set(["/api/status", "/api/unload"]);
const GROUP_PREFIXES = [
  "/api/models",
  "/api/engines",
  "/api/directories",
  "/api/downloads",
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
  return ["/api/models", "/api/engines", "/api/directories"].some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}
