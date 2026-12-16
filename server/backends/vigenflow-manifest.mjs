// VigenFlow loras.jsonc 文本操作：在带注释的 JSONC 清单里定位、读取、插入与删除条目。
//
// 只做文本层面的解析与替换，保留原有注释与其他字段；写入使用临时文件替换，
// 避免服务读到半个文件。

import { statSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { engineHome } from "../engines/registry.mjs";
import { weightsDirectory } from "./vigenflow.mjs";

export function manifestPath(model) {
  const home = engineHome("vigenflow");
  const directory = weightsDirectory(model);
  return path.join(home, "server_running", "exe_models", directory, "loras.jsonc");
}

// Civitai 版本标识；清单里的 source 通常带 ?modelVersionId=。
export function sourceVersionId(source) {
  if (typeof source !== "string" || source === "") {
    return null;
  }
  try {
    const value = new URL(source).searchParams.get("modelVersionId");
    return value !== null && /^\d+$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function objectField(text, key) {
  const pattern = new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`);
  const match = pattern.exec(text);
  if (match === null) {
    return "";
  }
  try {
    return String(JSON.parse(match[1]));
  } catch {
    return "";
  }
}

export function manifestFile(manifest, file) {
  const value = String(file ?? "");
  if (value === "") {
    return null;
  }
  return path.isAbsolute(value) ? value : path.resolve(path.dirname(manifest), value);
}

function fileExists(manifest, file) {
  const target = manifestFile(manifest, file);
  if (target === null) {
    return false;
  }
  try {
    const info = statSync(target);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}

export function manifestEntries(text, manifest) {
  const array = findLorasArray(text);
  if (array === null) {
    return { array: null, entries: [] };
  }
  const entries = topLevelObjects(array.body).map((object) => {
    const block = array.body.slice(object.start, object.end);
    const file = objectField(block, "file");
    const source = objectField(block, "source");
    return {
      start: object.start,
      end: object.end,
      file,
      source,
      enabled: /"enabled"\s*:\s*true/.test(block),
      version: sourceVersionId(source),
      exists: fileExists(manifest, file),
    };
  });
  return { array, entries };
}

export function findLorasArray(text) {
  const key = /"loras"\s*:\s*\[/.exec(text);
  if (key === null) {
    return null;
  }
  const start = key.index + key[0].lastIndexOf("[");
  let depth = 1;
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      quote = true;
      continue;
    }
    if (char === "[") {
      depth += 1;
      continue;
    }
    if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        return { start, end: index, body: text.slice(start + 1, index) };
      }
    }
  }
  throw new Error("VigenFlow 的 loras.jsonc 中 LoRA 数组没有闭合");
}

export function hasEntries(body) {
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    const next = body[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      return true;
    }
    if (char === "{") {
      return true;
    }
  }
  return false;
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function entryText(name, file, trigger, source, license) {
  const fields = [
    ["name", name],
    ["file", file.replace(/\\/g, "/")],
    ["scale", 1.0],
    ["trigger", trigger],
    ["source", source],
    ["license", license],
    ["enabled", false],
  ];
  const body = fields
    .map(([key, value]) => `            ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(",\n");
  return `\n        {\n${body}\n        }`;
}

export function replaceFileField(text, file) {
  const pattern = /"file"\s*:\s*("(?:[^"\\]|\\.)*")/;
  if (!pattern.test(text)) {
    return text;
  }
  return text.replace(pattern, `"file": ${JSON.stringify(file)}`);
}

export async function writeManifest(manifest, text) {
  const temporary = `${manifest}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, text, "utf8");
  try {
    await rename(temporary, manifest);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export function topLevelObjects(body) {
  const objects = [];
  let start = -1;
  let depth = 0;
  let quote = false;
  let escape = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    const next = body[index + 1];
    if (lineComment) {
      if (char === "\n") {
        lineComment = false;
      }
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escape) {
        escape = false;
      } else if (char === "\\") {
        escape = true;
      } else if (char === '"') {
        quote = false;
      }
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"') {
      quote = true;
      continue;
    }
    if (char === "{") {
      if (depth === 0) {
        start = index;
      }
      depth += 1;
      continue;
    }
    if (char === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        objects.push({ start, end: index + 1 });
        start = -1;
      }
    }
  }
  return objects;
}

export function normalizeFile(value) {
  const normalized = value.replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function objectFile(text) {
  const value = objectField(text, "file");
  return value === "" ? "" : normalizeFile(value);
}

export function removeObject(body, object) {
  let start = object.start;
  let end = object.end;
  let before = start - 1;
  while (before >= 0 && /\s/.test(body[before])) {
    before -= 1;
  }
  if (body[before] === ",") {
    start = before;
  } else {
    let after = end;
    while (after < body.length && /\s/.test(body[after])) {
      after += 1;
    }
    if (body[after] === ",") {
      end = after + 1;
    }
  }
  return body.slice(0, start) + body.slice(end);
}
