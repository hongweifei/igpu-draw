// MCP 工具：模型查询、文本对话、图片生成、图片编辑、视频生成与结果查询。

import { withScope } from "../core/scopes.mjs";
import { gatewayModels, resolveRoute } from "../gateway/resolve.mjs";
import { routeChat } from "../gateway/chat.mjs";
import { routeMedia } from "../gateway/media.mjs";
import { recordGatewayRoute } from "../gateway/stats.mjs";
import { localLoras } from "../loras/index.mjs";
import { getResult, listResults } from "../results/index.mjs";
import { scanLoraResources } from "../resources/index.mjs";

function textContent(text) {
  return { type: "text", text: String(text) };
}

function jsonContent(value) {
  return textContent(JSON.stringify(value, null, 2));
}

function positiveInteger(value, fallback, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    return fallback;
  }
  return number;
}

function optionalNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeImages(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label} 需要是非空数组`);
  }
  return value.map((item, index) => {
    if (typeof item === "string") {
      return { mime: "image/png", data: item.replace(/^data:[^;]+;base64,/, "") };
    }
    if (item === null || typeof item !== "object" || typeof item.data !== "string" || item.data === "") {
      throw new Error(`${label}[${index}] 缺少 base64 数据`);
    }
    return {
      mime: typeof item.mimeType === "string" && item.mimeType !== "" ? item.mimeType : "image/png",
      data: item.data.replace(/^data:[^;]+;base64,/, ""),
    };
  });
}

function imageList(media, output, resultId) {
  return media.map((item, index) => {
    if (output === "video" || item.mime.startsWith("video/")) {
      return {
        type: "resource",
        resource: {
          uri: `igpu-draw://results/${resultId}/video/${index}`,
          mimeType: item.mime,
          blob: item.data,
        },
      };
    }
    return {
      type: "image",
      data: item.data,
      mimeType: item.mime,
    };
  });
}

function loraList(value) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.map((item) => {
    if (typeof item === "string") {
      return { file: item, weight: 1 };
    }
    if (item === null || typeof item !== "object") {
      throw new Error("loras 条目需要是字符串或对象");
    }
    return {
      ...(typeof item.id === "string" && item.id !== "" ? { id: item.id } : {}),
      ...(typeof item.file === "string" && item.file !== "" ? { file: item.file } : {}),
      ...(typeof item.label === "string" && item.label !== "" ? { label: item.label } : {}),
      ...(typeof item.trigger === "string" && item.trigger !== "" ? { trigger: item.trigger } : {}),
      ...(item.weight === undefined ? {} : { weight: Number(item.weight) }),
    };
  });
}

function generationBody(args, output) {
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  if (prompt === "") {
    throw new Error("prompt 不能为空");
  }
  const body = {
    prompt,
    negative_prompt: typeof args.negative_prompt === "string" ? args.negative_prompt : "",
    size: typeof args.size === "string" ? args.size : undefined,
    seed: Number.isInteger(Number(args.seed)) ? Number(args.seed) : undefined,
    steps: optionalNumber(args.steps),
    cfg_scale: optionalNumber(args.cfg_scale),
    timeout_ms: optionalNumber(args.timeout_ms),
    n: positiveInteger(args.n, 1, 1, 4),
    loras: loraList(args.loras),
  };
  if (Array.isArray(args.images)) {
    const images = normalizeImages(args.images, "images");
    body.references = images;
  }
  if (typeof args.mask === "string" && args.mask !== "") {
    body.mask = args.mask.replace(/^data:[^;]+;base64,/, "");
  }
  if (output === "video" && Array.isArray(args.images) && args.images.length > 1) {
    throw new Error("视频生成最多接受一张图片参考");
  }
  return body;
}

async function generate(scope, args, output, requireImages = false) {
  if (requireImages && !Array.isArray(args.images)) {
    throw new Error("该工具需要 images 图片数组");
  }
  const body = generationBody(args, output);
  return withScope(scope, async () => {
    const route = await resolveRoute(scope, args.model, output);
    const started = Date.now();
    try {
      const generated = await routeMedia(route, body, output);
      recordGatewayRoute(scope, route.id, {
        ok: true,
        nodeId: route.targets?.[0]?.nodeId ?? "",
        ms: Date.now() - started,
        media: generated.media.length,
      });
      const kind = output === "video" ? "视频" : "图片";
      return {
        content: [
          textContent(`模型 ${route.id} 生成 ${generated.media.length} 个${kind}，结果 ${generated.result.id}`),
          ...imageList(generated.media, output, generated.result.id),
        ],
      };
    } catch (error) {
      recordGatewayRoute(scope, route.id, {
        ok: false,
        nodeId: route.targets?.[0]?.nodeId ?? "",
        ms: Date.now() - started,
        error: error.message,
      });
      throw error;
    }
  });
}

export const TOOLS = [
  {
    name: "list_models",
    description: "列出当前账号可用的网关模型与输入输出能力。",
    inputSchema: {
      type: "object",
      properties: {
        output: { type: "string", enum: ["text", "image", "video"] },
        target: {
          type: "string",
          enum: ["node", "online"],
          description: "node 为计算节点（本机或远程），online 为在线模型",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "chat",
    description: "使用当前账号的在线文本模型完成一次对话。",
    inputSchema: {
      type: "object",
      properties: {
        model: { type: "string", description: "自动模型标识，省略时选择可用文本模型" },
        messages: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              role: { type: "string", enum: ["system", "user", "assistant", "tool"] },
              content: {},
            },
            required: ["role", "content"],
          },
        },
        temperature: { type: "number" },
        max_tokens: { type: "integer", minimum: 1, maximum: 200000 },
      },
      required: ["messages"],
      additionalProperties: false,
    },
  },
  {
    name: "generate_image",
    description: "使用计算节点或在线模型生成图片，返回图片内容。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string", description: "自动模型标识，省略时优先选择本机节点的图片模型，其次远程节点" },
        negative_prompt: { type: "string" },
        size: { type: "string", description: "例如 1024x1024" },
        steps: { type: "integer", minimum: 1 },
        cfg_scale: { type: "number" },
        seed: { type: "integer" },
        n: { type: "integer", minimum: 1, maximum: 4, default: 1 },
        loras: {
          type: "array",
          items: {
            anyOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  id: { type: "string" },
                  file: { type: "string" },
                  label: { type: "string" },
                  trigger: { type: "string" },
                  weight: { type: "number", minimum: -2, maximum: 2 },
                },
                additionalProperties: false,
              },
            ],
          },
        },
        timeout_ms: { type: "integer", minimum: 1000 },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_image",
    description: "使用参考图生成或编辑图片，返回图片内容。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string" },
        negative_prompt: { type: "string" },
        images: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              data: { type: "string", description: "base64 或 data URL" },
              mimeType: { type: "string" },
            },
            required: ["data"],
          },
        },
        mask: { type: "string", description: "可选 base64 蒙版" },
        size: { type: "string" },
        steps: { type: "integer", minimum: 1 },
        cfg_scale: { type: "number" },
        seed: { type: "integer" },
        n: { type: "integer", minimum: 1, maximum: 4, default: 1 },
        loras: { type: "array" },
        timeout_ms: { type: "integer", minimum: 1000 },
      },
      required: ["prompt", "images"],
      additionalProperties: false,
    },
  },
  {
    name: "generate_video",
    description: "使用在线视频模型生成视频，返回视频资源。",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string" },
        images: {
          type: "array",
          maxItems: 1,
          items: {
            type: "object",
            properties: {
              data: { type: "string" },
              mimeType: { type: "string" },
            },
            required: ["data"],
          },
        },
        size: { type: "string" },
        seed: { type: "integer" },
        timeout_ms: { type: "integer", minimum: 1000 },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "list_results",
    description: "列出当前账号的生成结果。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0 },
        q: { type: "string" },
        scope: { type: "string", enum: ["public", "private"] },
        media: { type: "string", enum: ["all", "image", "video"] },
        sort: { type: "string", enum: ["newest", "oldest", "duration", "resolution"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_result",
    description: "读取单个生成结果的元数据与媒体清单。",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_loras",
    description: "列出本机 LoRA 文件与触发词。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

async function callChat(scope, args) {
  if (!Array.isArray(args.messages) || args.messages.length === 0) {
    throw new Error("messages 需要是非空数组");
  }
  return withScope(scope, async () => {
    const route = await resolveRoute(scope, args.model, "text");
    const started = Date.now();
    try {
      const { result } = await routeChat(route, {
        messages: args.messages,
        temperature: optionalNumber(args.temperature),
        max_tokens: optionalNumber(args.max_tokens),
      });
      recordGatewayRoute(scope, route.id, {
        ok: true,
        nodeId: route.targets?.[0]?.nodeId ?? "",
        ms: Date.now() - started,
        usage: result.usage,
      });
      return {
        content: [textContent(result.text === "" ? "(空回复)" : result.text)],
      };
    } catch (error) {
      recordGatewayRoute(scope, route.id, {
        ok: false,
        nodeId: route.targets?.[0]?.nodeId ?? "",
        ms: Date.now() - started,
        error: error.message,
      });
      throw error;
    }
  });
}

export async function callTool(scope, name, args = {}) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("工具参数需要是对象");
  }
  if (name === "list_models") {
    const output = args.output;
    const target = args.target;
    const models = (await gatewayModels(scope)).filter((model) =>
      (output === undefined || model.output.includes(output))
      && (target === undefined || model.target === target));
    return { content: [jsonContent(models)] };
  }
  if (name === "chat") {
    return callChat(scope, args);
  }
  if (name === "generate_image") {
    return generate(scope, args, "image");
  }
  if (name === "edit_image") {
    return generate(scope, args, "image", true);
  }
  if (name === "generate_video") {
    return generate(scope, args, "video");
  }
  if (name === "list_results") {
    const result = await withScope(scope, () => listResults({
      limit: positiveInteger(args.limit, 60, 1, 200),
      offset: positiveInteger(args.offset, 0, 0, Number.MAX_SAFE_INTEGER),
      q: typeof args.q === "string" ? args.q : "",
      scope: args.scope === "private" ? "private" : "public",
      media: ["all", "image", "video"].includes(args.media) ? args.media : "all",
      sort: ["newest", "oldest", "duration", "resolution"].includes(args.sort) ? args.sort : "newest",
    }));
    return { content: [jsonContent(result)] };
  }
  if (name === "get_result") {
    if (typeof args.id !== "string" || args.id === "") {
      throw new Error("缺少结果标识");
    }
    const result = await withScope(scope, () => getResult(args.id));
    if (result === null) {
      throw new Error("生成结果不存在");
    }
    return { content: [jsonContent(result)] };
  }
  if (name === "list_loras") {
    await scanLoraResources({ force: false });
    return { content: [jsonContent(localLoras())] };
  }
  throw new Error(`未知工具：${name}`);
}
