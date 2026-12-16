// 模型文件名清洗：站点文件名可能来自任意用户，必须先变成安全的单段文件名。
//
// 结果在所有平台上都合法：去掉路径分隔符、控制字符与 Windows 保留字符，
// 避免保留设备名与 . / ..，并按 UTF-8 字节长度截断到常见文件系统的 255 字节上限。

import path from "node:path";

const MAX_NAME_BYTES = 255;
const MAX_EXTENSION_BYTES = 16;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

function truncateName(name, extension) {
  const limit = MAX_NAME_BYTES - Buffer.byteLength(extension);
  let bytes = 0;
  let stem = "";
  for (const char of name) {
    const size = Buffer.byteLength(char);
    if (bytes + size > limit) {
      break;
    }
    stem += char;
    bytes += size;
  }
  return `${stem === "" ? "model" : stem}${extension}`;
}

export function safeLoraFileName(value) {
  let safe = safeFileName(value, "lora.safetensors");
  if (!safe.toLowerCase().endsWith(".safetensors")) {
    safe = `${safe}.safetensors`;
  }
  const stem = safe.slice(0, -".safetensors".length).slice(0, 120) || "lora";
  return `${stem}.safetensors`;
}

export function safeFileName(value, fallback = "model.safetensors") {
  const base = path.basename(String(value ?? "").replace(/\\/g, "/"));
  let cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (cleaned === "" || cleaned === "." || cleaned === "..") {
    cleaned = fallback;
  }
  if (RESERVED.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  const rawExtension = path.extname(cleaned);
  const extension = rawExtension !== "" && Buffer.byteLength(rawExtension) <= MAX_EXTENSION_BYTES
    ? rawExtension
    : "";
  const stem = extension === "" ? cleaned : cleaned.slice(0, -extension.length);
  if (Buffer.byteLength(cleaned) <= MAX_NAME_BYTES) {
    return cleaned;
  }
  return truncateName(stem, extension);
}
