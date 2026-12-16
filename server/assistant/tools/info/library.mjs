// 内容库查询工具：只读取当前登录账号自己的生成结果，返回紧凑元数据供模型回答与选择 id。

import { getResult, listResults } from "../../../results/index.mjs";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function clipped(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

// 支持 YYYY-MM-DD（按服务器本地时区的整天）或 ISO 时间；返回 UTC ISO 字符串。
function dateBoundary(value, end) {
  if (typeof value !== "string" || value.trim() === "") {
    return { value: "" };
  }
  const text = value.trim();
  const match = DATE_ONLY.exec(text);
  if (match !== null) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = end
      ? new Date(year, month - 1, day, 23, 59, 59, 999)
      : new Date(year, month - 1, day, 0, 0, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return { error: `日期不合法：${text}` };
    }
    return { value: date.toISOString() };
  }
  const time = Date.parse(text);
  if (Number.isNaN(time)) {
    return { error: `时间格式不正确：${text}` };
  }
  return { value: new Date(time).toISOString() };
}

function compactItem(result) {
  const images = Array.isArray(result.images) ? result.images : [];
  return {
    id: result.id,
    createdAt: result.createdAt,
    prompt: clipped(result.prompt, 320),
    negativePrompt: clipped(result.negativePrompt, 160),
    presetId: result.presetId,
    presetLabel: result.presetLabel,
    channel: result.channel,
    channelLabel: result.channelLabel,
    mode: result.mode,
    modeLabel: result.modeLabel,
    width: result.width,
    height: result.height,
    steps: result.steps,
    cfgScale: result.cfgScale,
    seed: result.seed,
    seedMode: result.seedMode,
    sampler: result.sampler,
    scheduler: result.scheduler,
    batchSize: result.batchSize,
    strength: result.strength,
    referenceCount: result.referenceCount,
    loras: Array.isArray(result.loras)
      ? result.loras.map((item) => ({ label: item.label || item.id, trigger: item.trigger, weight: item.weight }))
      : [],
    favorite: result.favorite === true,
    private: result.private === true,
    nsfw: result.nsfw === true,
    imageCount: result.imageCount ?? images.length,
    videoCount: result.videoCount ?? 0,
    media: images.slice(0, 12).map((item) => ({
      index: item.index,
      kind: item.kind,
      width: item.width,
      height: item.height,
      mime: item.mime,
    })),
    durationMs: result.durationMs,
  };
}

export const librarySearchTool = {
  name: "library_search",
  label: "查询内容库",
  event: "library",
  description: "在当前登录账号自己的内容库中搜索或筛选生成结果（关键词、模型/通道、日期、收藏、空间、类型、内容分级、排序），返回结果元数据与结果 id。只读；回答关于用户自己生成结果的问题或执行收藏/私密/删除/作参考图/重绘/放大前，先用它取得真实 id。",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "关键词，匹配提示词、负向词、模型名称、通道或结果 id。" },
      result_id: { type: "string", description: "可选；直接读取指定结果 id 的详情。" },
      favorite_only: { type: "boolean", description: "true 时只返回已收藏结果。" },
      scope: { type: "string", enum: ["public", "private"], description: "内容空间：public 公开结果（默认），private 私密空间。" },
      content: { type: "string", enum: ["all", "sfw", "nsfw"], description: "内容分级筛选，默认 all。" },
      media: { type: "string", enum: ["all", "image", "video"], description: "媒体类型筛选，默认 all。" },
      channel: { type: "string", description: "可选；按通道 id 筛选。" },
      sort: { type: "string", enum: ["newest", "oldest", "duration", "resolution"], description: "排序方式，默认 newest。" },
      date_from: { type: "string", description: "起始日期或时间，例如 2026-12-16；按服务器本地时区整天包含。" },
      date_to: { type: "string", description: "结束日期或时间，例如 2026-12-16；按服务器本地时区整天包含。" },
      limit: { type: "integer", minimum: 1, maximum: 20, description: "返回结果数量，1 到 20，默认 8。" },
    },
    additionalProperties: false,
  },
  async execute(args, { sendEvent }) {
    const query = typeof args.query === "string" ? args.query.trim().slice(0, 120) : "";
    const resultId = typeof args.result_id === "string" ? args.result_id.trim() : "";
    const label = resultId !== "" ? `结果 ${resultId}` : query;
    sendEvent("library", { phase: "running", query: label });
    try {
      if (resultId !== "") {
        const result = await getResult(resultId);
        if (result === null) {
          throw new Error("生成结果不存在或不属于当前账号");
        }
        const item = compactItem(result);
        const step = { type: "library", query: label, total: 1, count: 1 };
        sendEvent("library", { phase: "done", ...step });
        return { step, payload: { total: 1, items: [item] } };
      }
      const from = dateBoundary(args.date_from, false);
      if (from.error !== undefined) {
        throw new Error(from.error);
      }
      const to = dateBoundary(args.date_to, true);
      if (to.error !== undefined) {
        throw new Error(to.error);
      }
      if (from.value !== "" && to.value !== "" && from.value > to.value) {
        throw new Error("起始日期不能晚于结束日期");
      }
      const limit = Math.min(20, Math.max(1, Number(args.limit) || 8));
      const payload = await listResults({
        limit,
        offset: 0,
        q: query,
        favorite: args.favorite_only === true ? true : null,
        scope: args.scope === "private" ? "private" : "public",
        content: ["all", "sfw", "nsfw"].includes(args.content) ? args.content : "all",
        media: ["all", "image", "video"].includes(args.media) ? args.media : "all",
        channel: typeof args.channel === "string" && args.channel.trim() !== "" ? args.channel.trim() : "all",
        sort: ["newest", "oldest", "duration", "resolution"].includes(args.sort) ? args.sort : "newest",
        from: from.value,
        to: to.value,
      });
      const items = payload.items.map(compactItem);
      const step = {
        type: "library",
        query,
        total: payload.total,
        count: items.length,
        scope: args.scope === "private" ? "private" : "public",
      };
      sendEvent("library", { phase: "done", ...step });
      return {
        step,
        payload: {
          total: payload.total,
          mediaTotal: payload.mediaTotal,
          returned: items.length,
          nextOffset: payload.nextOffset,
          facets: payload.facets,
          items,
        },
      };
    } catch (error) {
      const message = String(error.message ?? "查询内容库失败");
      sendEvent("library", { phase: "error", query: label, message });
      return {
        step: { type: "library", query: label, error: message },
        payload: { error: message },
      };
    }
  },
};
