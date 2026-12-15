// 助手本地文件读取目录：账号级配置，不再依赖环境变量。
//
// 项目根目录始终允许读取；这里只保存用户额外添加的目录。保存时解析真实
// 路径并确认目录存在，读取时再经过一次边界检查。

import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { readDocument, writeDocument } from "../core/documents.mjs";
import { expandHome } from "../core/platform.mjs";
import { ROOT } from "../core/paths.mjs";

const DOCUMENT_KIND = "assistant-read-roots";
const DOCUMENT_NAME = "config";
const MAX_ROOTS = 16;

function saved() {
  const value = readDocument(DOCUMENT_KIND, DOCUMENT_NAME);
  if (value === null || !Array.isArray(value.roots)) {
    return [];
  }
  return value.roots.filter((item) => typeof item === "string" && item !== "");
}

export async function readExtraRoots() {
  return saved();
}

export async function readRootsView() {
  return {
    defaultRoot: ROOT,
    roots: saved(),
  };
}

export async function saveReadRoots(body) {
  const values = Array.isArray(body?.roots) ? body.roots : [];
  if (values.length > MAX_ROOTS) {
    throw new Error(`最多配置 ${MAX_ROOTS} 个附加读取目录`);
  }
  const roots = [];
  const seen = new Set();
  let projectRoot = ROOT;
  try {
    projectRoot = await realpath(ROOT);
  } catch {
    // 项目根目录不可解析时保留原始路径。
  }
  for (const value of values) {
    const text = typeof value === "string" ? value.trim() : "";
    if (text === "") {
      continue;
    }
    const candidate = path.resolve(text.startsWith("~") ? expandHome(text) : text);
    let target;
    try {
      target = await realpath(candidate);
      const info = await stat(target);
      if (!info.isDirectory()) {
        throw new Error("不是目录");
      }
    } catch {
      throw new Error(`读取目录不存在或不可访问：${text}`);
    }
    if (target === path.parse(target).root) {
      throw new Error("不能把文件系统根目录加入读取范围");
    }
    if (seen.has(target) || target === projectRoot) {
      continue;
    }
    seen.add(target);
    roots.push(target);
  }
  writeDocument(DOCUMENT_KIND, DOCUMENT_NAME, { roots });
  return readRootsView();
}
