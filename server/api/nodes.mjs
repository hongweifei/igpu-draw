// 计算节点管理接口：本机节点固定排在第一项，远程节点由管理员配置。
//
// 列表只在远程缓存过期时探测；保存后立即尝试连接新节点，离线节点不会让接口失败。

import { allNodeViews, localNodeInfo } from "../nodes/providers.mjs";
import { deleteNode, refreshNodes, refreshStaleNodes, saveNode, testNode } from "../nodes/registry.mjs";
import { get, postJson } from "./define.mjs";

const ADMIN = { admin: true };

export const routes = [
  get(/^\/api\/nodes$/, async () => {
    await refreshStaleNodes();
    return { nodes: await allNodeViews() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/save$/, async (body) => {
    const saved = saveNode(body);
    await refreshNodes([saved.id]);
    return { nodes: await allNodeViews() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/delete$/, async (body) => {
    deleteNode(body?.id);
    return { nodes: await allNodeViews() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/refresh$/, async (body) => {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (id === "") {
      await refreshNodes(null);
    } else if (id !== "local") {
      await refreshNodes([id]);
    }
    return { nodes: await allNodeViews() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/test$/, async (body) => {
    if (body?.id === "local") {
      const info = await localNodeInfo();
      return {
        ok: true,
        node: info.node,
        hardware: info.hardware,
        presetCount: info.presets.length,
      };
    }
    return testNode(body);
  }, ADMIN),
];
