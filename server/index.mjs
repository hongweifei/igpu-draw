// 服务入口：先读取项目根目录的 .env，再启动应用。

import { loadEnv } from "./core/env.mjs";

loadEnv();
await import("./app.mjs");
