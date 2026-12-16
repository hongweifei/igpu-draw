// 助手工具参数校验：只支持工具 schema 用到的 JSON Schema 子集。
//
// 校验失败立即返回明确原因，不做隐式类型转换或猜测，避免模型传错参数后静默落空。

function label(path) {
  return path === "" ? "参数" : `参数 ${path}`;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateValue(schema, value, path) {
  if (schema === null || typeof schema !== "object") {
    return null;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${label(path)} 只能是：${schema.enum.join("、")}`;
  }
  const type = schema.type;
  if (type === "object") {
    if (!isPlainObject(value)) {
      return `${label(path)} 需要是对象`;
    }
    const properties = schema.properties ?? {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
      if (value[key] === undefined) {
        return `缺少${label(path === "" ? key : `${path}.${key}`)}`;
      }
    }
    if (Number.isInteger(schema.minProperties) && Object.keys(value).length < schema.minProperties) {
      return `${label(path)} 至少需要 ${schema.minProperties} 个字段`;
    }
    for (const [key, item] of Object.entries(value)) {
      const child = properties[key];
      if (child === undefined) {
        if (schema.additionalProperties === false) {
          return `不支持的${label(path === "" ? key : `${path}.${key}`)}`;
        }
        continue;
      }
      const error = validateValue(child, item, path === "" ? key : `${path}.${key}`);
      if (error !== null) {
        return error;
      }
    }
    return null;
  }
  if (type === "array") {
    if (!Array.isArray(value)) {
      return `${label(path)} 需要是数组`;
    }
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) {
      return `${label(path)} 至少需要 ${schema.minItems} 项`;
    }
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) {
      return `${label(path)} 最多 ${schema.maxItems} 项`;
    }
    if (schema.items !== undefined) {
      for (const [index, item] of value.entries()) {
        const error = validateValue(schema.items, item, `${path}[${index}]`);
        if (error !== null) {
          return error;
        }
      }
    }
    return null;
  }
  if (type === "integer" || type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || (type === "integer" && !Number.isInteger(value))) {
      return `${label(path)} 需要是${type === "integer" ? "整数" : "数字"}`;
    }
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      return `${label(path)} 不能小于 ${schema.minimum}`;
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      return `${label(path)} 不能大于 ${schema.maximum}`;
    }
    return null;
  }
  if (type === "string") {
    if (typeof value !== "string") {
      return `${label(path)} 需要是字符串`;
    }
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) {
      return `${label(path)} 不能超过 ${schema.maxLength} 个字符`;
    }
    return null;
  }
  if (type === "boolean") {
    if (typeof value !== "boolean") {
      return `${label(path)} 需要是布尔值`;
    }
    return null;
  }
  return null;
}

export function validateArguments(schema, value) {
  const error = validateValue(schema, value, "");
  return error === null ? { ok: true, value } : { ok: false, error };
}

export function parseArguments(call) {
  const raw = typeof call?.arguments === "string" ? call.arguments.trim() : "";
  if (raw === "") {
    return { ok: true, value: {} };
  }
  try {
    const value = JSON.parse(raw);
    if (!isPlainObject(value)) {
      return { ok: false, error: "工具参数需要是 JSON 对象" };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, error: "工具参数不是合法 JSON" };
  }
}
