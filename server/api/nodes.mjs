// 计算节点管理接口：本机节点固定排在第一项，远程节点由管理员配置。
//
// 列表只在远程缓存过期时探测；直连节点保存后立即尝试连接，链路节点等待
// 节点主动轮询。离线节点不会让接口失败，链路令牌只在创建/轮换时返回一次。
// 当前节点（node-context）是按账号保存的上下文，成员可在可用节点间切换。

import { allNodeViews, localNodeInfo } from "../nodes/node-info.mjs";
import { activeNodeId, availableNodesView, setActiveNode } from "../nodes/active.mjs";
import { setNodeGrants } from "../nodes/grants.mjs";
import { invalidateLinkNode } from "../nodes/link-broker.mjs";
import { refreshNodes, refreshStaleNodes } from "../nodes/catalog-cache.mjs";
import { testNode } from "../nodes/node-views.mjs";
import { deleteNode, nodeConfig, rotateLinkToken, saveNode } from "../nodes/registry.mjs";
import { nodeServiceOwner, nodeServiceToken, rotateNodeServiceToken } from "../nodes/service.mjs";
import { get, postJson } from "./define.mjs";
import { HttpError } from "../core/http.mjs";

const ADMIN = { admin: true };

export const routes = [
  get(/^\/api\/nodes\/available$/, () => availableNodesView()),
  postJson(/^\/api\/nodes\/active$/, (body) => setActiveNode(body?.id)),
  get(/^\/api\/nodes$/, async () => {
    await refreshStaleNodes();
    return { activeNodeId: activeNodeId(), nodes: await allNodeViews() };
  }, ADMIN),
  get(/^\/api\/nodes\/service-token$/, () => ({ token: nodeServiceToken(), owner: nodeServiceOwner() }), ADMIN),
  postJson(/^\/api\/nodes\/service-token$/, () => ({ token: rotateNodeServiceToken(), owner: nodeServiceOwner() }), ADMIN),
  postJson(/^\/api\/nodes\/grants$/, async (body) => {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (id === "" || id === "local" || nodeConfig(id) === null) {
      throw new HttpError(404, "计算节点不存在");
    }
    setNodeGrants(id, body?.users);
    return { nodes: await allNodeViews(), activeNodeId: activeNodeId() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/save$/, async (body) => {
    const { node: saved, linkToken } = saveNode(body);
    if (linkToken !== null || saved.transport === "direct") {
      invalidateLinkNode(saved.id, "节点传输方式已更新");
    }
    if (saved.enabled !== true) {
      invalidateLinkNode(saved.id, "计算节点已停用");
    }
    if (linkToken === null) {
      await refreshNodes([saved.id]);
    }
    const nodes = await allNodeViews();
    return { nodes, linkToken, activeNodeId: activeNodeId() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/link-token$/, async (body) => {
    const { node, linkToken } = rotateLinkToken(body?.id);
    invalidateLinkNode(node.id, "链路令牌已轮换");
    const nodes = await allNodeViews();
    return { nodes, linkToken, activeNodeId: activeNodeId() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/delete$/, async (body) => {
    const id = deleteNode(body?.id);
    invalidateLinkNode(id, "计算节点已删除");
    const nodes = await allNodeViews();
    return { nodes, activeNodeId: activeNodeId() };
  }, ADMIN),
  postJson(/^\/api\/nodes\/refresh$/, async (body) => {
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (id === "") {
      await refreshNodes(null);
    } else if (id !== "local") {
      await refreshNodes([id]);
    }
    const nodes = await allNodeViews();
    return { nodes, activeNodeId: activeNodeId() };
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
