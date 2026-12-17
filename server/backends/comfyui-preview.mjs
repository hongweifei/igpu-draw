// ComfyUI WebSocket 预览：解析采样进度与二进制预览帧。
//
// 预览连接失败不影响生成；没有中间帧时仍按历史接口取最终图片。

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

function handlePreviewMessage(event, context, progressNodes) {
  const data = event.data;
  if (typeof data === "string") {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (message.type === "progress" && message.data !== undefined) {
      const node = message.data.node ?? message.node;
      if (
        progressNodes instanceof Set
        && node !== undefined
        && !progressNodes.has(String(node))
      ) {
        return;
      }
      const value = Number(message.data.value);
      const total = Number(message.data.max);
      if (Number.isFinite(value) && Number.isFinite(total)) {
        context.progress({ stage: "sampling", completed: value, total, detail: "采样中" });
      }
    }
    return;
  }
  if (data instanceof ArrayBuffer) {
    const frame = readPreviewFrame(data);
    if (frame !== null) {
      context.preview(frame.base64, frame.mime);
    }
  }
}

export async function openPreviewSocket(clientId, context, progressNodes = null) {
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
      handlePreviewMessage(event, context, progressNodes);
    });
    socket.addEventListener("error", () => {
      settle(null);
    });
    socket.addEventListener("close", () => {
      settle(null);
    });
  });
}
