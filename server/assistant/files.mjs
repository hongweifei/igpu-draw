// 助手本地文件读取：目录、文本行范围、图片与二进制元数据。
//
// 读取范围限制在项目根目录与显式配置的附加目录；路径先解析真实路径再检查
// 边界，避免通过符号链接读到允许目录之外。读取结果不包含二进制内容。

import { open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../core/paths.mjs";
import { expandHome } from "../core/platform.mjs";
import { readExtraRoots } from "./read-roots.mjs";

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_DIRECTORY_ENTRIES = 300;
const MAX_TEXT_LINES = 1000;
const MAX_TEXT_CHARS = 24000;
const MAX_PATH_LENGTH = 2000;
const IGNORED_DIRECTORIES = new Set([".git", ".tmp", "node_modules", "dist", "venv", ".venv", "__pycache__"]);
const SENSITIVE_FILES = /(^\.env(?:\.|$)|\.(?:pem|key|p12|pfx)$|^id_(?:rsa|dsa|ecdsa|ed25519)$|credential|secret)/i;
const TEXT_EXTENSIONS = new Set([
  ".c", ".cc", ".cfg", ".conf", ".cpp", ".cs", ".css", ".csv", ".env", ".go", ".h", ".hpp",
  ".html", ".ini", ".java", ".js", ".json", ".jsx", ".kt", ".log", ".lua", ".md", ".mjs",
  ".php", ".properties", ".ps1", ".py", ".rb", ".rs", ".scss", ".sh", ".sql", ".svg", ".toml",
  ".ts", ".tsx", ".txt", ".vue", ".xml", ".yaml", ".yml",
]);
const MIME_TYPES = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".webp": "image/webp",
  ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

async function configuredRoots() {
  return [...new Set([ROOT, ...(await readExtraRoots())])];
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function resolvePath(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "" || text.length > MAX_PATH_LENGTH || text.includes("\0")) {
    throw new Error("文件路径不正确");
  }
  const candidate = path.resolve(text.startsWith("~") ? expandHome(text) : path.isAbsolute(text) ? text : path.join(ROOT, text));
  let target;
  try {
    target = await realpath(candidate);
  } catch {
    throw new Error(`文件或目录不存在：${text}`);
  }
  if (SENSITIVE_FILES.test(path.basename(target))) {
    throw new Error("该文件属于敏感文件，助手不能读取");
  }
  const allowed = [];
  for (const root of await configuredRoots()) {
    try {
      allowed.push(await realpath(root));
    } catch {
      // 不存在的附加目录不参与允许范围。
    }
  }
  if (!allowed.some((root) => inside(root, target))) {
    throw new Error("该路径不在助手允许读取的目录内");
  }
  return target;
}

function ignored(name, includeIgnored) {
  return includeIgnored !== true && IGNORED_DIRECTORIES.has(name);
}

async function directoryListing(target, includeIgnored) {
  const entries = await readdir(target, { withFileTypes: true });
  const visible = [];
  for (const entry of entries) {
    if (ignored(entry.name, includeIgnored) || SENSITIVE_FILES.test(entry.name)) {
      continue;
    }
    const entryPath = path.join(target, entry.name);
    let info = null;
    try {
      info = await stat(entryPath);
    } catch {
      info = null;
    }
    visible.push({
      name: entry.name,
      directory: entry.isDirectory(),
      symlink: entry.isSymbolicLink(),
      bytes: info?.isFile() ? info.size : 0,
      modified: info?.mtime?.toISOString() ?? "",
    });
  }
  visible.sort((left, right) => {
    if (left.directory !== right.directory) {
      return left.directory ? -1 : 1;
    }
    return left.name.localeCompare(right.name);
  });
  const shown = visible.slice(0, MAX_DIRECTORY_ENTRIES);
  const lines = shown.map((entry) => {
    const kind = entry.directory ? "目录" : entry.symlink ? "链接" : "文件";
    return `${kind}\t${entry.name}${entry.directory ? "/" : ""}${entry.bytes > 0 ? `\t${entry.bytes} 字节` : ""}`;
  });
  return {
    path: target,
    kind: "directory",
    total: visible.length,
    entries: shown,
    content: [`目录：${target}`, ...lines, visible.length > shown.length ? `…还有 ${visible.length - shown.length} 项` : ""]
      .filter((line) => line !== "")
      .join("\n"),
  };
}

function imageSize(buffer, extension) {
  try {
    if (extension === ".png" && buffer.length >= 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    if (extension === ".gif" && buffer.length >= 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
    if (extension === ".webp" && buffer.length >= 30) {
      if (buffer.toString("ascii", 12, 16) === "VP8X") {
        return {
          width: 1 + buffer.readUIntLE(24, 3),
          height: 1 + buffer.readUIntLE(27, 3),
        };
      }
    }
    if ((extension === ".jpg" || extension === ".jpeg") && buffer.length > 4) {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = buffer[offset + 1];
        const size = buffer.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xc3 && offset + 9 < buffer.length) {
          return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
        }
        offset += 2 + size;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function binaryResult(target, info, extension, buffer) {
  const mime = MIME_TYPES[extension] ?? "application/octet-stream";
  const isImage = mime.startsWith("image/");
  const dimensions = isImage ? imageSize(buffer, extension) : null;
  const lines = [
    `文件：${target}`,
    `类型：${isImage ? "图片" : "二进制"}`,
    `MIME：${mime}`,
    `大小：${info.size} 字节`,
    ...(dimensions === null ? [] : [`尺寸：${dimensions.width}×${dimensions.height}`]),
    ...(isImage ? ["图片内容未发送给模型；需要观察时请添加为附件。"] : []),
  ];
  return {
    path: target,
    kind: isImage ? "image" : "binary",
    mime,
    size: info.size,
    width: dimensions?.width ?? null,
    height: dimensions?.height ?? null,
    modified: info.mtime.toISOString(),
    content: lines.join("\n"),
  };
}

async function readPrefix(target, length) {
  const handle = await open(target, "r");
  try {
    const buffer = Buffer.alloc(Math.max(0, length));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function textResult(target, info, offset, limit, buffer) {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  const total = lines.length;
  const start = Math.max(1, Math.min(total, Number.isInteger(offset) ? offset : 1));
  const size = Math.max(1, Math.min(MAX_TEXT_LINES, Number.isInteger(limit) ? limit : 200));
  const end = Math.min(total, start + size - 1);
  const numbered = [];
  let used = 0;
  let clipped = false;
  for (let index = start; index <= end; index += 1) {
    const line = `${index}\t${lines[index - 1]}`;
    if (used + line.length + 1 > MAX_TEXT_CHARS) {
      clipped = true;
      break;
    }
    numbered.push(line);
    used += line.length + 1;
  }
  return {
    path: target,
    kind: "text",
    size: info.size,
    modified: info.mtime.toISOString(),
    lineCount: total,
    offset: start,
    limit: size,
    endLine: start + numbered.length - 1,
    truncated: info.size > MAX_FILE_BYTES || clipped || end < total,
    content: numbered.join("\n"),
  };
}

export async function readAssistantFile({ path: requested, offset, limit, includeIgnored } = {}) {
  const target = await resolvePath(requested);
  const info = await stat(target);
  if (info.isDirectory()) {
    return await directoryListing(target, includeIgnored === true);
  }
  if (!info.isFile()) {
    throw new Error("只能读取普通文件或目录");
  }
  const extension = path.extname(target).toLowerCase();
  const header = await readPrefix(target, 8192);
  const binary = header.includes(0)
    || (!TEXT_EXTENSIONS.has(extension) && !MIME_TYPES[extension]?.startsWith("image/") && header.some((byte) => byte < 9));
  if (binary) {
    const metadata = info.size > header.length ? await readPrefix(target, 64 * 1024) : header;
    return binaryResult(target, info, extension, metadata);
  }
  const buffer = await readPrefix(target, Math.min(info.size, MAX_FILE_BYTES));
  return await textResult(target, info, Number(offset), Number(limit), buffer);
}
