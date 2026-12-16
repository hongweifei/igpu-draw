// 本机节点标识：供远程计算节点发现时区分不同机器。
//
// 节点标识只生成一次并保存在机器设置中，重启服务后保持不变。

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readMachineSetting, writeMachineSetting } from "../core/machine-settings.mjs";
import { PLATFORM, platformLabel } from "../core/platform.mjs";
import { ROOT } from "../core/paths.mjs";

export const LOCAL_NODE_ID = "local";

const NODE_ID_KEY = "node-id";
let cachedVersion = null;

function packageVersion() {
  if (cachedVersion === null) {
    try {
      const payload = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
      cachedVersion = typeof payload.version === "string" && payload.version !== "" ? payload.version : "0.0.0";
    } catch {
      cachedVersion = "0.0.0";
    }
  }
  return cachedVersion;
}

function machineNodeId() {
  const existing = readMachineSetting(NODE_ID_KEY, null);
  if (typeof existing === "string" && existing !== "") {
    return existing;
  }
  const id = randomUUID();
  writeMachineSetting(NODE_ID_KEY, id);
  return id;
}

export function nodeIdentity() {
  return {
    id: machineNodeId(),
    hostname: os.hostname(),
    platform: PLATFORM,
    platformLabel: platformLabel(PLATFORM),
    version: packageVersion(),
  };
}
