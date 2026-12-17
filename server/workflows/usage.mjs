// 工作流引用关系：检查自定义模型配置中引用的工作流文件名，并在重命名时原子更新。
//
// 自定义模型按机器保存在 documents 表中；这里直接读取原始文档，避免因某条配置
// 暂时校验失败而漏掉引用。扫描范围覆盖 ComfyUI 检查点/组件/工作流模式的
// textToImage、referenceEdit、inpaint 以及未来可能出现的任何 *workflow* 字段。

import { listDocuments, writeDocument } from "../core/documents.mjs";
import { machineScope } from "../core/scopes.mjs";

const CUSTOM_MODEL_KIND = "custom-model";
const MACHINE = machineScope();

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWorkflowField(key) {
  return key === "textToImage"
    || key === "referenceEdit"
    || key === "inpaint"
    || /workflow/i.test(key);
}

function collectFromValue(value, pathParts, target, found) {
  if (typeof value === "string") {
    if (isWorkflowField(pathParts[pathParts.length - 1] ?? "") && value === target) {
      found.push({
        path: pathParts.join("."),
        key: pathParts[pathParts.length - 1],
      });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      collectFromValue(item, [...pathParts, String(index)], target, found);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (!isWorkflowField(key)) {
        continue;
      }
      collectFromValue(item, [...pathParts, key], target, found);
    }
  }
}

function collectReferences(data, target) {
  const found = [];
  if (!isPlainObject(data)) {
    return found;
  }
  const config = isPlainObject(data.config) ? data.config : data;
  for (const [key, value] of Object.entries(config)) {
    if (!isWorkflowField(key)) {
      continue;
    }
    collectFromValue(value, ["config", key], target, found);
  }
  return found;
}

function modelEntry(document, references) {
  const data = isPlainObject(document.data) ? document.data : {};
  return {
    id: typeof data.id === "string" && data.id !== "" ? data.id : document.name,
    label: typeof data.label === "string" && data.label.trim() !== "" ? data.label.trim() : document.name,
    channel: typeof data.channel === "string" ? data.channel : "",
    fields: [...new Set(references.map((item) => item.key))],
  };
}

// 所有工作流名称到引用它的自定义模型的映射。
export function workflowModelUsage() {
  const usage = new Map();
  const documents = listDocuments(CUSTOM_MODEL_KIND, MACHINE);
  for (const document of documents) {
    const data = document.data;
    if (!isPlainObject(data)) {
      continue;
    }
    const config = isPlainObject(data.config) ? data.config : data;
    const names = new Set();
    const visit = (value, key) => {
      if (typeof value === "string") {
        if (isWorkflowField(key) && value !== "") {
          names.add(value);
        }
        return;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          visit(item, key);
        }
        return;
      }
      if (isPlainObject(value)) {
        for (const [childKey, item] of Object.entries(value)) {
          if (isWorkflowField(childKey)) {
            visit(item, childKey);
          }
        }
      }
    };
    for (const [key, value] of Object.entries(config)) {
      if (isWorkflowField(key)) {
        visit(value, key);
      }
    }
    for (const name of names) {
      const references = collectReferences(data, name);
      if (references.length === 0) {
        continue;
      }
      const list = usage.get(name) ?? [];
      const entry = modelEntry(document, references);
      if (!list.some((item) => item.id === entry.id)) {
        list.push(entry);
      }
      usage.set(name, list);
    }
  }
  return usage;
}

export function workflowModelReferences(name) {
  const target = typeof name === "string" ? name : "";
  if (target === "") {
    return [];
  }
  const found = [];
  for (const document of listDocuments(CUSTOM_MODEL_KIND, MACHINE)) {
    const references = collectReferences(document.data, target);
    if (references.length > 0) {
      found.push({ document, references });
    }
  }
  return found;
}

function rewriteValue(value, key, oldName, newName) {
  if (typeof value === "string") {
    return isWorkflowField(key) && value === oldName ? newName : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteValue(item, key, oldName, newName));
  }
  if (isPlainObject(value)) {
    let changed = false;
    const next = {};
    for (const [childKey, item] of Object.entries(value)) {
      const rewritten = rewriteValue(item, childKey, oldName, newName);
      if (rewritten !== item) {
        changed = true;
      }
      next[childKey] = rewritten;
    }
    return changed ? next : value;
  }
  return value;
}

// 在调用方的事务内更新所有引用 oldName 的自定义模型，保持原始字段与顺序不变。
export function renameWorkflowModelReferences(oldName, newName) {
  const updated = [];
  for (const { document } of workflowModelReferences(oldName)) {
    const data = isPlainObject(document.data) ? document.data : {};
    const config = isPlainObject(data.config) ? data.config : data;
    const nextConfig = rewriteValue(config, "config", oldName, newName);
    const nextData = config === data
      ? nextConfig
      : { ...data, config: nextConfig };
    if (nextData === data) {
      continue;
    }
    writeDocument(CUSTOM_MODEL_KIND, document.name, nextData, {
      scope: MACHINE,
      ordinal: document.ordinal ?? 0,
    });
    const references = collectReferences(nextData, newName);
    updated.push(modelEntry(document, references));
  }
  return updated;
}
