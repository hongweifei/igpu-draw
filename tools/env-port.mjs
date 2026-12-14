// 输出启动脚本需要的端口：优先读取 .env，其次环境变量与 8765。

import { loadEnv } from "../server/core/env.mjs";

loadEnv();
process.stdout.write(String(process.env.PORT ?? 8765));
