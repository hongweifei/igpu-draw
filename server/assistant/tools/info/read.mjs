// 本地文件读取工具：执行在服务端工具循环内，结果回传给模型继续推理。

import { readAssistantFile } from "../../files.mjs";

function clipped(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

export const readTool = {
  name: "read",
  label: "读取本地文件",
  event: "read",
  description: "读取本地任意可访问的文件或目录。支持目录列表、文本文件行范围、图片尺寸与二进制元数据；相对路径按项目根目录解析，绝对路径与 ~ 路径可直接读取。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "文件或目录路径；相对路径按项目根目录解析。" },
      offset: { type: "integer", minimum: 1, description: "文本起始行，从 1 开始，默认 1。" },
      limit: { type: "integer", minimum: 1, maximum: 1000, description: "文本读取行数，1 到 1000，默认 200。" },
    },
    required: ["path"],
    additionalProperties: false,
  },
  async execute(args, { sendEvent, contentLimit }) {
    const requested = args.path.trim();
    const offset = args.offset ?? 1;
    const limit = args.limit ?? 200;
    sendEvent("read", { phase: "running", path: requested });
    try {
      const result = await readAssistantFile({ path: requested, offset, limit });
      const step = {
        type: "read",
        path: result.path,
        kind: result.kind,
        bytes: result.size,
        lines: result.lineCount ?? 0,
        offset: result.offset ?? null,
        endLine: result.endLine ?? null,
        entries: Array.isArray(result.entries) ? result.entries.length : 0,
        width: result.width ?? null,
        height: result.height ?? null,
        mime: result.mime ?? "",
        truncated: result.truncated === true,
      };
      sendEvent("read", { phase: "done", ...step });
      const content = clipped(result.content, Math.max(600, contentLimit - 1500));
      const { entries, ...payload } = result;
      return {
        step,
        payload: {
          ...payload,
          content,
        },
      };
    } catch (error) {
      const message = String(error.message ?? "读取失败");
      sendEvent("read", { phase: "error", path: requested, message });
      return {
        step: { type: "read", path: requested, error: message },
        payload: { error: message },
      };
    }
  },
};
