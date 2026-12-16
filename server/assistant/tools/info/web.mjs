// 联网工具：web_search 与 fetch_url 在服务端循环内执行，结果回传给模型。

import { fetchPage, searchWeb } from "../../web.mjs";

function clipped(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

const searchTool = {
  name: "web_search",
  label: "网页搜索",
  event: "web",
  description: "搜索公开网页，用于最新事实、新闻、价格、版本、文档或用户明确要求联网查证的内容。",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "简短的搜索关键词。" },
      max_results: { type: "integer", minimum: 1, maximum: 8, description: "返回结果数量，1 到 8，默认 5。" },
    },
    required: ["query"],
    additionalProperties: false,
  },
  async execute(args, { sendEvent }) {
    const query = args.query.trim().slice(0, 300);
    if (query === "") {
      const error = "搜索关键词不能为空";
      sendEvent("web", { phase: "error", name: "web_search", message: error });
      return { step: { type: "search", query, error }, payload: { error } };
    }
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
  },
};

const fetchTool = {
  name: "fetch_url",
  label: "读取网页",
  event: "web",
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
  async execute(args, { sendEvent, contentLimit }) {
    const url = args.url.trim().slice(0, 1000);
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
          content: clipped(result.content, Math.max(600, contentLimit - 1500)),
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
  },
};

export const webTools = [searchTool, fetchTool];
