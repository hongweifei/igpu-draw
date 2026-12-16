// 媒体公共处理：图片格式嗅探、data URL 与附件列表清洗。
//
// 网关、在线模型、助手与结果落盘共用同一套字节识别规则，避免各自维护魔数。

export function sniffImageMime(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 12
    && buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (buffer.length >= 6 && buffer.toString("ascii", 0, 3) === "GIF") {
    return "image/gif";
  }
  return "";
}

export function mediaKind(item) {
  return item.mime.startsWith("video/") ? "video" : "image";
}

export function cleanMedia(value, maximum = 10) {
  if (!Array.isArray(value)) {
    return [];
  }
  const media = [];
  for (const item of value.slice(0, maximum)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const mime = typeof item.mime === "string" ? item.mime.trim().toLowerCase() : "";
    const data = typeof item.data === "string" ? item.data.trim() : "";
    if (data === "" || (!mime.startsWith("image/") && !mime.startsWith("video/"))) {
      continue;
    }
    media.push({ mime, data });
  }
  return media;
}

export function formatDataUrl(mime, data) {
  return `data:${mime};base64,${data}`;
}

export function parseDataUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(text);
  if (match === null) {
    return null;
  }
  return { mime: match[1].toLowerCase(), data: match[2] };
}
