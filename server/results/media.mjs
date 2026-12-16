// 生成结果媒体：编码识别、尺寸读取与文件流输出。
//
// 只负责图片与视频的字节层处理，不接触数据库与结果元数据。

import { createReadStream } from "node:fs";

export function decodeMedia(value) {
  const text = typeof value === "string" ? value : "";
  const base64 = text.replace(/^data:[^;]+;base64,/, "").trim();
  if (base64 === "") {
    throw new Error("生成结果包含空媒体");
  }
  return Buffer.from(base64, "base64");
}

export function imageMime(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") {
    return { ext: ".png", mime: "image/png" };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { ext: ".webp", mime: "image/webp" };
  }
  return { ext: ".png", mime: "image/png" };
}

export function imageDimensions(buffer, mime) {
  if (mime === "image/png" && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker >= 0xc0 && marker <= 0xc3) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      const length = buffer.readUInt16BE(offset + 2);
      if (length <= 0) {
        break;
      }
      offset += 2 + length;
    }
  }
  return { width: 0, height: 0 };
}

export function videoFormat(mime) {
  if (mime === "video/webm") {
    return { ext: ".webm", mime: "video/webm" };
  }
  if (mime === "video/quicktime") {
    return { ext: ".mov", mime: "video/quicktime" };
  }
  return { ext: ".mp4", mime: "video/mp4" };
}

export function writeResultImage(response, image) {
  response.writeHead(200, {
    "content-type": image.mime,
    "content-length": image.bytes,
    "cache-control": "public, max-age=31536000, immutable",
  });
  createReadStream(image.file).on("error", () => response.destroy()).pipe(response);
}
