// 自定义模型预设：把任意已安装权重接入目录、参数面板与生成后端。
//
// 配置按机器保存在 SQLite 的 documents 表中，定义属于当前机器并供所有账号共享；
// 字段校验与通道归一化在 schema.mjs。

import { listDocuments, replaceDocuments } from "../../core/documents.mjs";
import { machineScope } from "../../core/scopes.mjs";
import { cleanText } from "../../core/util.mjs";
import { assertChannelHardware, normalizeCustomPreset } from "./schema.mjs";

const DOCUMENT_KIND = "custom-model";
const MACHINE = machineScope();

function readAll() {
  return listDocuments(DOCUMENT_KIND, MACHINE)
    .map((item) => item.data)
    .filter((item) => item !== null && typeof item === "object")
    .map((item) => {
      try {
        return normalizeCustomPreset(item, item.id ? { id: item.id } : null);
      } catch {
        return null;
      }
    })
    .filter((item) => item !== null);
}

async function writeAll(list) {
  replaceDocuments(DOCUMENT_KIND, list.map((item, index) => ({
    name: item.id,
    data: item,
    ordinal: index,
  })), MACHINE);
}

export function customPresets() {
  return readAll().map((preset) => ({ ...preset }));
}

export function saveCustomPreset(input) {
  const channel = cleanText(input.channel, 30);
  assertChannelHardware(channel);
  const list = readAll().slice();
  const id = cleanText(input.id, 80);
  const index = id === "" ? -1 : list.findIndex((item) => item.id === id);
  if (id !== "" && index === -1) {
    throw new Error("要编辑的自定义模型不存在");
  }
  const existing = index === -1 ? null : list[index];
  const normalized = normalizeCustomPreset(input, existing);
  if (existing === null) {
    list.push(normalized);
  } else {
    list[index] = normalized;
  }
  return writeAll(list).then(() => ({ ...normalized }));
}

export async function deleteCustomPreset(id) {
  const value = cleanText(id, 80);
  const list = readAll();
  const next = list.filter((item) => item.id !== value);
  if (next.length === list.length) {
    throw new Error("自定义模型不存在");
  }
  await writeAll(next);
  return { id: value, deleted: true };
}
