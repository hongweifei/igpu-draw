// 计算节点提供者：本机节点在进程内执行，远程节点通过直连 HTTP 或反向链路执行。
//
// 生成派发按预设的 nodeId 选择提供者；本机节点直接调用现有后端，远程节点
// 提交远程作业并轮询进度。两者的接口保持一致，便于生成与 LoRA 走同一路径。

import { HttpError } from "../core/http.mjs";
import { PORT } from "../core/paths.mjs";
import { sleep } from "../core/util.mjs";
import { byChannel } from "../backends/index.mjs";
import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { channelLoras } from "../loras/index.mjs";
import { catalogView } from "../models/catalog.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { cancelNodeJob, fetchNodeInfo, fetchNodeJob, fetchNodeLoras, submitNodeJob } from "./client.mjs";
import { nodeIdentity } from "./identity.mjs";
import { nodeGrantUserIds } from "./grants.mjs";
import { nodeCacheEntry, presetSummary, refreshNodes, remoteNodeViews, requireEnabledNode } from "./registry.mjs";
import { activeNodeId } from "./active.mjs";
import { MAX_NODE_FORWARD_DEPTH, clampForwardDepth } from "./forward-depth.mjs";

export const LOCAL_NODE_ID = "local";
const POLL_MS = 500;
const TIMEOUT_MS = 15 * 60 * 1000;

// 本机节点信息：只包含本机可用且非在线的预设，避免节点之间链式转发。
export async function localNodeInfo() {
  const view = await withReadiness(catalogView(sdPaths()));
  const presets = view.presets.filter(
    (preset) => preset.nodeId === LOCAL_NODE_ID
      && preset.nodeLocal !== false
      && preset.usable === true
      && preset.channel !== "online",
  );
  return {
    node: nodeIdentity(),
    hardware: view.hardware,
    presets,
    backend: view.backend,
  };
}

// 转发节点信息：节点对外暴露当前节点可执行的非在线预设。
// 本机为当前节点时包含本机与启用子节点的转发预设；当前节点为远程 B 时只暴露 B 的预设。
// refreshDepth 限制向下刷新层数，深度为 0 时只使用已有缓存，避免节点环路递归。
export async function forwardingNodeInfo({ refreshDepth = MAX_NODE_FORWARD_DEPTH } = {}) {
  const depth = clampForwardDepth(refreshDepth);
  if (depth > 0) {
    await refreshNodes(null, { refreshDepth: depth - 1 });
  }
  const active = activeNodeId();
  const view = await withReadiness(catalogView(sdPaths()));
  const presets = view.presets.filter(
    (preset) => preset.channel !== "online"
      && preset.usable === true
      && (Number.isInteger(preset.forwardDepth) ? preset.forwardDepth : 0) <= MAX_NODE_FORWARD_DEPTH
      && (active === LOCAL_NODE_ID || (preset.nodeId ?? LOCAL_NODE_ID) === active),
  );
  let hardware = view.hardware;
  let backend = view.backend;
  if (active !== LOCAL_NODE_ID) {
    const info = nodeCacheEntry(active)?.info ?? null;
    if (info?.hardware !== undefined && info?.hardware !== null) {
      hardware = info.hardware;
    }
    if (info?.backend !== undefined && info?.backend !== null) {
      backend = info.backend;
    }
  }
  return {
    node: nodeIdentity(),
    hardware,
    presets,
    backend,
  };
}

export async function localNodeView() {
  const info = await localNodeInfo();
  return {
    id: LOCAL_NODE_ID,
    local: true,
    name: "本机节点",
    transport: "local",
    baseUrl: `http://127.0.0.1:${PORT}`,
    enabled: true,
    hasToken: false,
    status: { online: true, error: "", fetchedAt: Date.now(), lastErrorAt: null },
    node: info.node,
    hardware: info.hardware,
    presets: info.presets.map(presetSummary),
  };
}

export async function allNodeViews() {
  const local = await localNodeView();
  const remote = remoteNodeViews({ includeToken: true }).map((node) => ({
    ...node,
    grants: nodeGrantUserIds(node.id),
  }));
  return [local, ...remote];
}

function localLoraModel(preset, override) {
  const text = typeof override === "string" ? override.trim() : "";
  if (text !== "") {
    return text;
  }
  if (preset.channel !== "npu") {
    return "";
  }
  const npu = preset.npu ?? preset.config ?? {};
  if (typeof npu.model === "string" && npu.model !== "") {
    return npu.model;
  }
  return typeof npu.editModel === "string" ? npu.editModel : "";
}

function assertLocalPreset(preset) {
  if (preset.nodeId !== LOCAL_NODE_ID || preset.nodeLocal === false) {
    throw new HttpError(400, "该预设不属于本机节点");
  }
}

const localProvider = {
  kind: "local",
  id: LOCAL_NODE_ID,
  async info() {
    return localNodeInfo();
  },
  async generate(preset, options, context) {
    assertLocalPreset(preset);
    return byChannel(preset.channel).generate(preset, options, context);
  },
  async loras(preset, options = {}, { model = "" } = {}) {
    assertLocalPreset(preset);
    if (preset.channel === "online") {
      throw new HttpError(400, "在线模型不支持 LoRA");
    }
    return channelLoras(preset.channel, localLoraModel(preset, model), options);
  },
};

async function runRemoteJob(node, remotePresetId, options, context) {
  const remoteJobId = await submitNodeJob(node, remotePresetId, options);
  let cancelSent = false;
  const cancelRemote = async () => {
    if (cancelSent) {
      return;
    }
    cancelSent = true;
    await cancelNodeJob(node, remoteJobId);
  };
  context.external(remoteJobId, cancelRemote);
  if (context.cancelled) {
    await cancelRemote().catch(() => {});
    throw new Error("作业已取消");
  }
  const deadline = Date.now() + TIMEOUT_MS;
  let previewVersion = null;
  while (true) {
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    if (Date.now() > deadline) {
      await cancelRemote().catch(() => {});
      throw new Error("远程生成超时");
    }
    let job;
    try {
      job = await fetchNodeJob(node, remoteJobId, previewVersion);
    } catch (error) {
      if (context.cancelled) {
        throw new Error("作业已取消");
      }
      throw error;
    }
    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    if (typeof job.previewVersion === "number") {
      previewVersion = job.previewVersion;
    }
    if (typeof job.preview === "string" && job.preview !== "") {
      context.preview(
        job.preview,
        typeof job.previewMime === "string" && job.previewMime !== "" ? job.previewMime : "image/png",
      );
    }
    if (job.progress !== null && typeof job.progress === "object") {
      context.progress(job.progress);
    }
    if (job.status === "completed") {
      return {
        images: Array.isArray(job.images) ? job.images : [],
        videos: Array.isArray(job.videos) ? job.videos : [],
      };
    }
    if (job.status === "failed") {
      throw new Error(job.error || "远程生成失败");
    }
    if (job.status === "cancelled") {
      throw new Error("远程作业已取消");
    }
    await sleep(POLL_MS);
  }
}

function remoteProvider(node) {
  return {
    kind: "remote",
    id: node.id,
    node,
    async info() {
      return fetchNodeInfo(node, { timeoutMs: 5000 });
    },
    async generate(preset, options, context) {
      const presetId = preset.nodePresetId ?? preset.remote?.presetId;
      if (typeof presetId !== "string" || presetId === "") {
        throw new Error("远程预设信息不完整");
      }
      return runRemoteJob(node, presetId, options, context);
    },
    async loras(preset, options = {}) {
      const presetId = preset.nodePresetId ?? preset.remote?.presetId;
      if (typeof presetId !== "string" || presetId === "") {
        throw new HttpError(400, "远程预设信息不完整");
      }
      return fetchNodeLoras(node, presetId, options);
    },
  };
}

export function nodeProvider(nodeId) {
  if (typeof nodeId !== "string" || nodeId === "" || nodeId === LOCAL_NODE_ID) {
    return localProvider;
  }
  return remoteProvider(requireEnabledNode(nodeId));
}

export { localProvider };
