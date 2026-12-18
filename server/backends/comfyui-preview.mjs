// ComfyUI WebSocket：解析节点阶段、采样进度与二进制预览帧。
//
// 进度连接失败不影响生成；没有中间帧时仍按历史接口取最终图片。

import { findEngine } from "../engines/registry.mjs";

const PORT = findEngine("comfyui").port;

// 消息前 4 字节是事件类型，随后 4 字节是图片格式，其余是图片字节。
function readPreviewFrame(buffer) {
  if (buffer.byteLength < 8) {
    return null;
  }
  const view = new DataView(buffer);
  if (view.getUint32(0) !== 1) {
    return null;
  }
  const format = view.getUint32(4);
  if (format !== 1 && format !== 2) {
    return null;
  }
  const bytes = new Uint8Array(buffer, 8);
  return {
    mime: format === 1 ? "image/jpeg" : "image/png",
    base64: Buffer.from(bytes).toString("base64"),
  };
}

function nodeStage(classType) {
  const type = typeof classType === "string" ? classType : "";
  if (/^LoadImage/i.test(type)) {
    return { stage: "conditioning", detail: "读取参考图与蒙版" };
  }
  if (/VAEEncode/i.test(type)) {
    return { stage: "conditioning", detail: "编码参考图" };
  }
  if (/VAEDecode/i.test(type)) {
    return { stage: "decoding", detail: "解码图像" };
  }
  if (/^(?:SaveImage|SaveVideo|SaveAnimated|SaveAudio)/i.test(type)) {
    return { stage: "saving", detail: "保存图片" };
  }
  if (/^Preview/i.test(type)) {
    return { stage: "preparing", detail: "预览中间结果" };
  }
  if (/Sampler/i.test(type) && !/Select$/i.test(type)) {
    return { stage: "sampling", detail: "采样中" };
  }
  if (/TextGenerate/i.test(type)) {
    return { stage: "prompting", detail: "扩写提示词" };
  }
  if (/TextEncode/i.test(type)) {
    return { stage: "conditioning", detail: "编码提示词" };
  }
  if (/Loader|Load/i.test(type)) {
    return { stage: "loading", detail: "加载模型" };
  }
  if (/Empty.*Latent|ResolutionSelector|LatentImage/i.test(type)) {
    return { stage: "preparing", detail: "准备画布" };
  }
  return { stage: "preparing", detail: "准备采样" };
}

function handleSocketMessage(event, context, options) {
  const data = event.data;
  if (typeof data === "string") {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.type === "executing") {
      const nodeId = message.data?.node;
      if (nodeId === null || nodeId === undefined) {
        return;
      }
      const type = options.nodeTypes?.get(String(nodeId));
      const stage = nodeStage(type);
      if (stage.stage === "sampling") {
        context.progress({
          stage: "sampling",
          completed: 0,
          total: options.steps ?? 1,
          detail: stage.detail,
        });
      } else {
        context.progress({
          stage: stage.stage,
          completed: 0,
          total: 0,
          detail: stage.detail,
        });
      }
      return;
    }
    if (message.type === "progress" && message.data !== undefined) {
      const node = message.data.node ?? message.node;
      if (
        options.samplerNodes instanceof Set
        && node !== undefined
        && !options.samplerNodes.has(String(node))
      ) {
        return;
      }
      const value = Number(message.data.value);
      const total = Number(message.data.max);
      if (Number.isFinite(value) && Number.isFinite(total)) {
        if (total > 0 && value >= total) {
          context.progress({
            stage: "postprocessing",
            completed: value,
            total,
            detail: "采样完成，正在准备后续处理",
          });
        } else {
          context.progress({ stage: "sampling", completed: value, total, detail: "采样中" });
        }
      }
    }
    return;
  }
  if (data instanceof ArrayBuffer && options.preview === true) {
    const frame = readPreviewFrame(data);
    if (frame !== null) {
      context.preview(frame.base64, frame.mime);
    }
  }
}

export async function openComfySocket(clientId, context, options = {}) {
  if (typeof WebSocket !== "function") {
    return null;
  }
  return await new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws?clientId=${encodeURIComponent(clientId)}`);
    socket.binaryType = "arraybuffer";
    let settled = false;
    let timer = null;

    const settle = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    timer = setTimeout(() => {
      settle(null);
      try {
        socket.close();
      } catch {
      }
    }, 3000);

    socket.addEventListener("open", () => {
      settle(socket);
    });
    socket.addEventListener("message", (event) => {
      handleSocketMessage(event, context, options);
    });
    socket.addEventListener("error", () => {
      settle(null);
    });
    socket.addEventListener("close", () => {
      settle(null);
    });
  });
}
