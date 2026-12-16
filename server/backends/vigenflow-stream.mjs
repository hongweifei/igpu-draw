// VigenFlow 图像响应解析：普通 JSON 与 SSE 实时预览事件共用同一入口。

function eventType(event, data) {
  return typeof data.type === "string" ? data.type : event;
}

function parseEvent(block, onPreview) {
  let event = "";
  const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  const data = JSON.parse(dataLines.join("\n"));
  const type = eventType(event, data);
  if (type === "error" || event === "error") {
    const message = data.message ?? data.error ?? "VigenFlow 生成失败";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  if (type.endsWith(".partial_image")) {
    if (typeof data.b64_json === "string" && data.b64_json !== "") {
      const mime = data.output_format === "jpeg" ? "image/jpeg" : "image/png";
      onPreview(data.b64_json, mime, data);
    }
    return null;
  }
  if (type.endsWith(".completed")) {
    return data;
  }
  return null;
}

export async function consumeImageResponse(response, onPreview) {
  const contentType = String(response.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("text/event-stream")) {
    return response.json();
  }
  if (typeof onPreview !== "function") {
    throw new Error("VigenFlow 返回流式响应，但当前请求未启用预览回调");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = null;
  const process = (block) => {
    if (block.trim() === "") {
      return;
    }
    const data = parseEvent(block, onPreview);
    if (data !== null) {
      completed = data;
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary !== null) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        process(block);
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
    }
    buffer += decoder.decode();
    process(buffer);
  } finally {
    reader.releaseLock();
  }
  if (completed === null) {
    throw new Error("VigenFlow 没有返回最终图片");
  }
  if (typeof completed.b64_json === "string") {
    return {
      data: [{ b64_json: completed.b64_json }],
      metadata: completed.metadata ?? {},
      model: completed.model,
    };
  }
  if (typeof completed.url === "string") {
    return {
      data: [{ url: completed.url }],
      metadata: completed.metadata ?? {},
      model: completed.model,
    };
  }
  throw new Error("VigenFlow 完成的响应缺少图片数据");
}
