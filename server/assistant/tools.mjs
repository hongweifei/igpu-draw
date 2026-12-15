// 助手工具：绘图与联网工具的协议、调用片段聚合与结果清洗。

import { readAssistantFile } from "./files.mjs";
import { fetchPage, searchWeb } from "./web.mjs";

function drawToolSchema(name, description) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties: {
          prompt: { type: "string", description: "英文图像提示词，只包含提示词本身。" },
          negative_prompt: { type: "string", description: "英文负向词。" },
          use_images: { type: "boolean", description: "是否参考了本轮候选图片来写提示词。" },
          reference_indices: {
            type: "array",
            items: { type: "integer" },
            description: "需要加入生成参考图的候选图片序号，从 0 开始。",
          },
          width: { type: "integer", description: "可选输出宽度。" },
          height: { type: "integer", description: "可选输出高度。" },
          count: { type: "integer", description: "可选生成张数。" },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
    },
  };
}

function drawTools() {
  return [
    drawToolSchema(
      "generate_image",
      "使用用户选定的图像模型立即绘图。只在用户明确要求画图、生成图片、出图或渲染时调用。",
    ),
    drawToolSchema(
      "write_prompt",
      "把提示词、负向词与参考图填入画布，但不启动生成。用于用户只想准备提示词、调整参数或仍在讨论画面的情况。",
    ),
  ];
}

function readTools() {
  return [{
    type: "function",
    function: {
      name: "read",
      description: "读取本地项目文件或目录。支持目录列表、文本文件行范围、图片尺寸与二进制元数据；路径必须在项目根目录或配置的允许目录内。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件或目录路径；相对路径按项目根目录解析。" },
          offset: { type: "integer", description: "文本起始行，从 1 开始，默认 1。" },
          limit: { type: "integer", description: "文本读取行数，1 到 1000，默认 200。" },
          include_ignored: { type: "boolean", description: "目录列表是否包含 node_modules、.git 等默认忽略项。" },
        },
        required: ["path"],
        additionalProperties: false,
      },
    },
  }];
}

function webTools() {
  return [
    {
      type: "function",
      function: {
        name: "web_search",
        description: "搜索公开网页，用于最新事实、新闻、价格、版本、文档或用户明确要求联网查证的内容。",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string", description: "简短的搜索关键词。" },
            max_results: { type: "integer", description: "返回结果数量，1 到 8，默认 5。" },
          },
          required: ["query"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "fetch_url",
        description: "读取一个公开网页的正文与链接，用于核实搜索结果或用户给出的网址。",
        parameters: {
          type: "object",
          properties: {
            url: { type: "string", description: "要读取的 http 或 https 网址。" },
            focus: { type: "string", description: "可选；只关注页面中的某个问题或片段。" },
          },
          required: ["url"],
          additionalProperties: false,
        },
      },
    },
  ];
}

export function allTools(webEnabled, readEnabled = true) {
  return [
    ...drawTools(),
    ...(readEnabled ? readTools() : []),
    ...(webEnabled ? webTools() : []),
  ];
}

export function collectToolPart(parts, call) {
  const index = Number.isInteger(call.index) ? call.index : 0;
  const existing = parts.get(index) ?? {
    index,
    id: "",
    name: "",
    arguments: "",
  };
  if (typeof call.id === "string" && call.id !== "") {
    existing.id = call.id;
  }
  const name = call.function?.name;
  if (typeof name === "string" && name !== "") {
    existing.name = name;
  }
  const args = call.function?.arguments;
  if (typeof args === "string" && args !== "") {
    existing.arguments += args;
  }
  parts.set(index, existing);
}

export function rawToolCalls(parts) {
  return [...parts.values()]
    .sort((left, right) => left.index - right.index)
    .filter((part) => /^[A-Za-z0-9_-]{1,64}$/.test(part.name))
    .map((part, index) => ({
      id: part.id === "" ? `web_${Date.now()}_${index}` : part.id,
      name: part.name,
      arguments: part.arguments,
    }));
}

export function toolContentLimit(model) {
  const contextWindow = Number(model.contextWindow) || 32768;
  return Math.max(1800, Math.min(8000, Math.floor(contextWindow * 0.22)));
}

function clipped(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

export async function executeWebTool(call, sendEvent, model) {
  let args;
  try {
    args = JSON.parse(call.arguments === "" ? "{}" : call.arguments);
  } catch {
    const error = "工具参数不是合法 JSON";
    sendEvent("web", { phase: "error", name: call.name, message: error });
    return {
      step: { type: "error", message: error },
      payload: { error },
    };
  }
  if (call.name === "web_search") {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 300) : "";
    sendEvent("web", { phase: "running", type: "search", query });
    try {
      const result = await searchWeb(query, args.max_results);
      const results = result.results.map((item) => ({
        title: item.title,
        url: item.url,
        snippet: clipped(item.snippet, 400),
      }));
      const step = {
        type: "search",
        query: result.query,
        engine: result.engine,
        results,
      };
      sendEvent("web", { phase: "done", ...step });
      return { step, payload: { ...result, results } };
    } catch (error) {
      sendEvent("web", { phase: "error", type: "search", query, message: error.message });
      return {
        step: { type: "search", query, error: error.message },
        payload: { error: error.message },
      };
    }
  }
  if (call.name === "fetch_url") {
    const url = typeof args.url === "string" ? args.url.trim().slice(0, 1000) : "";
    const focus = typeof args.focus === "string" ? args.focus.trim().slice(0, 2000) : "";
    sendEvent("web", { phase: "running", type: "fetch", url });
    try {
      const result = await fetchPage(url, focus);
      const step = {
        type: "fetch",
        url: result.url,
        title: result.title,
        engine: result.engine,
        characters: result.content.length,
      };
      sendEvent("web", { phase: "done", ...step });
      return {
        step,
        payload: {
          ...result,
          content: clipped(result.content, Math.max(600, toolContentLimit(model) - 1500)),
          links: result.links.slice(0, 10),
        },
      };
    } catch (error) {
      sendEvent("web", { phase: "error", type: "fetch", url, message: error.message });
      return {
        step: { type: "fetch", url, error: error.message },
        payload: { error: error.message },
      };
    }
  }
  const error = `不支持的联网工具：${call.name}`;
  sendEvent("web", { phase: "error", name: call.name, message: error });
  return { step: { type: "error", message: error }, payload: { error } };
}

export async function executeReadTool(call, sendEvent, model) {
  let args;
  try {
    args = JSON.parse(call.arguments === "" ? "{}" : call.arguments);
  } catch {
    const error = "工具参数不是合法 JSON";
    sendEvent("read", { phase: "error", name: call.name, message: error });
    return { step: { type: "read", error }, payload: { error } };
  }
  const requested = typeof args.path === "string" ? args.path.trim().slice(0, 2000) : "";
  const offset = Number.isInteger(Number(args.offset)) ? Number(args.offset) : 1;
  const limit = Number.isInteger(Number(args.limit)) ? Math.max(1, Math.min(1000, Number(args.limit))) : 200;
  const includeIgnored = args.include_ignored === true;
  sendEvent("read", { phase: "running", path: requested });
  try {
    const result = await readAssistantFile({ path: requested, offset, limit, includeIgnored });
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
    const content = clipped(result.content, Math.max(600, toolContentLimit(model) - 1500));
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
}

export function cleanToolCalls(parts, imageCount) {
  const calls = [...parts.values()]
    .sort((left, right) => left.index - right.index)
    .map((part) => {
      if (part.name !== "generate_image" && part.name !== "write_prompt") {
        return null;
      }
      let args;
      try {
        args = JSON.parse(part.arguments === "" ? "{}" : part.arguments);
      } catch {
        return null;
      }
      if (typeof args.prompt !== "string" || args.prompt.trim() === "") {
        return null;
      }
      const negative = args.negative_prompt ?? args.negativePrompt ?? "";
      const rawIndices = Array.isArray(args.reference_indices) ? args.reference_indices : [];
      const referenceIndices = [...new Set(rawIndices
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item >= 0 && item < imageCount))];
      const width = Number.isFinite(Number(args.width)) ? Math.round(Number(args.width)) : null;
      const height = Number.isFinite(Number(args.height)) ? Math.round(Number(args.height)) : null;
      const count = Number.isFinite(Number(args.count)) ? Math.round(Number(args.count)) : null;
      return {
        name: part.name,
        arguments: {
          prompt: args.prompt.trim(),
          negativePrompt: typeof negative === "string" ? negative.trim() : "",
          useImages: imageCount > 0 && args.use_images === true,
          referenceIndices,
          width: width !== null && width >= 64 && width <= 4096 ? width : null,
          height: height !== null && height >= 64 && height <= 4096 ? height : null,
          count: count !== null && count >= 1 && count <= 8 ? count : null,
        },
      };
    })
    .filter((item) => item !== null);
  return calls.slice(0, 1);
}
