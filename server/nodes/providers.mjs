// 计算节点提供者：本机节点在进程内执行，远程节点通过直连 HTTP 或反向链路执行。
//
// 生成派发按预设的 nodeId 选择提供者；本机节点直接调用现有后端，远程节点
// 提交远程作业并轮询进度。两者的接口保持一致，便于生成与 LoRA 走同一路径。

import { HttpError } from "../core/http.mjs";
import { sleep } from "../core/util.mjs";
import { byChannel } from "../backends/index.mjs";
import { channelLoras } from "../loras/index.mjs";
import { cancelNodeJob, fetchNodeInfo, fetchNodeJob, fetchNodeLoras, submitNodeJob } from "./client.mjs";
import { requireEnabledNode } from "./registry.mjs";
import { localNodeInfo } from "./node-info.mjs";
import { LOCAL_NODE_ID } from "./identity.mjs";

const POLL_MS = 500;
const TIMEOUT_MS = 15 * 60 * 1000;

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
    if (Array.isArray(job.previews)) {
      for (const frame of job.previews) {
        if (frame === null || typeof frame !== "object" || typeof frame.data !== "string" || frame.data === "") {
          continue;
        }
        context.preview(
          frame.data,
          typeof frame.mime === "string" && frame.mime !== "" ? frame.mime : "image/png",
        );
      }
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
