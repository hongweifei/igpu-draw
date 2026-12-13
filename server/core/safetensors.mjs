// safetensors 文件头读取、LoRA 与基础模型元数据提取以及结构校验。
//
// safetensors 的前 8 字节是无符号小端整数，表示紧随其后的 JSON 头长度。
// 只读取文件头，不加载张量本体，因此对几 GB 的权重也只产生很小的读取量。

import { closeSync, openSync, readSync } from "node:fs";

export const MAX_HEADER_BYTES = 32 * 1024 * 1024;

const TRIGGER_KEYS = [
  "modelspec.trigger_phrase",
  "modelspec.trigger_words",
  "trigger_phrase",
  "trigger_words",
  "ss_trigger_words",
  "trigger_word",
  "activation_text",
  "trigger",
];

const BASE_MODEL_KEYS = [
  "ss_base_model_version",
  "modelspec.architecture",
  "modelspec.base_model",
  "base_model",
];

const TITLE_KEYS = ["modelspec.title", "ss_output_name", "modelspec.name"];

function readExact(descriptor, buffer, offset, length, position) {
  let done = 0;
  while (done < length) {
    const read = readSync(descriptor, buffer, offset + done, length - done, position + done);
    if (read <= 0) {
      return false;
    }
    done += read;
  }
  return true;
}

export function readSafetensorsHeader(file) {
  const descriptor = openSync(file, "r");
  try {
    const lengthBuffer = Buffer.alloc(8);
    if (!readExact(descriptor, lengthBuffer, 0, 8, 0)) {
      throw new Error("文件长度不足，不是有效的 safetensors");
    }
    const length = Number(lengthBuffer.readBigUInt64LE(0));
    if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_HEADER_BYTES) {
      throw new Error("文件头长度不合法，不是有效的 safetensors");
    }
    const header = Buffer.alloc(length);
    if (!readExact(descriptor, header, 0, length, 8)) {
      throw new Error("读取文件头失败，不是有效的 safetensors");
    }
    const parsed = JSON.parse(header.toString("utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("文件头不是对象，不是有效的 safetensors");
    }
    return parsed;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("文件头不是合法 JSON，不是有效的 safetensors");
    }
    throw error;
  } finally {
    closeSync(descriptor);
  }
}

export function readSafetensorsMetadata(file) {
  const header = readSafetensorsHeader(file);
  const metadata = header.__metadata__;
  return typeof metadata === "object" && metadata !== null && !Array.isArray(metadata) ? metadata : {};
}

export function normalizeTrigger(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter((item) => item !== "").join(", ");
  }
  if (typeof value !== "string") {
    return "";
  }
  const text = value.trim();
  if (text === "") {
    return "";
  }
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter((item) => item !== "").join(", ");
      }
    } catch {
      return text;
    }
  }
  return text;
}

function firstValue(values, keys) {
  for (const key of keys) {
    const value = values.get(key);
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return "";
}

export function readModelMetadata(file) {
  const metadata = readSafetensorsMetadata(file);
  const values = new Map(Object.entries(metadata).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    trigger: normalizeTrigger(firstValue(values, TRIGGER_KEYS)),
    baseModel: firstValue(values, BASE_MODEL_KEYS),
    title: firstValue(values, TITLE_KEYS),
    architecture: firstValue(values, ["modelspec.architecture"]),
  };
}

export function readLoraMetadata(file) {
  return readModelMetadata(file);
}

export function validatorFor(file) {
  return String(file).toLowerCase().endsWith(".safetensors") ? validateSafetensors : null;
}

// 结构校验：头部是对象，至少含一个张量，张量带形状与数据偏移。
export function validateSafetensors(file) {
  const header = readSafetensorsHeader(file);
  const tensors = Object.entries(header).filter(([key]) => key !== "__metadata__");
  if (tensors.length === 0) {
    throw new Error("文件中没有张量，不是有效的 safetensors");
  }
  for (const [, value] of tensors) {
    if (
      value === null ||
      typeof value !== "object" ||
      !Array.isArray(value.shape) ||
      !Array.isArray(value.data_offsets) ||
      value.data_offsets.length !== 2
    ) {
      throw new Error("张量信息不完整，不是有效的 safetensors");
    }
  }
}