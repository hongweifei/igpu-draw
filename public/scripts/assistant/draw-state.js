// AI 帮画：共享状态、灵感卡片常量与聊天记录持久化。

import { CHAT_KEY, readStored, removeStored, writeStored } from "../core/store.js";

export const STYLE_OPTIONS = [
  { value: "auto", label: "自动", meta: "由助手判断" },
  { value: "natural", label: "自然语言", meta: "连贯英文描述" },
  { value: "tags", label: "标签式", meta: "英文逗号分隔" },
];

export const coarsePointer = window.matchMedia("(pointer: coarse)");

export const INSPIRATIONS = [
  [
    {
      title: "人物立绘",
      hint: "银发红眼，雨夜霓虹街头，电影感",
      prompt: "银发红眼的少女，黑色卫衣，站在雨夜霓虹街头，电影感构图，冷色调，精细人物立绘",
    },
    {
      title: "产品摄影",
      hint: "蓝色马克杯，木质桌面，柔和棚拍光",
      prompt: "一只蓝色陶瓷马克杯，放在浅色木质桌面，柔和棚拍光，干净背景，产品摄影",
    },
    {
      title: "场景",
      hint: "黄昏灯塔，薄雾，胶片质感",
      prompt: "黄昏的海边灯塔，薄雾笼罩，胶片质感，广角构图，安静而辽阔",
    },
    {
      title: "二次元",
      hint: "夏日祭典，浴衣少女，烟花",
      prompt: "夏日祭典上的浴衣少女，烟花在夜空绽放，暖色灯笼，热闹的街道，精致二次元插画",
    },
    {
      title: "概念设计",
      hint: "机械鲸鱼，云海，巨大尺度",
      prompt: "巨大的机械鲸鱼游过云海，渺小的人类站在浮空岛边缘，史诗感概念设计",
    },
    {
      title: "海报",
      hint: "极简构成，黑红配色，大面积留白",
      prompt: "极简主义艺术展海报，大面积留白，黑红配色，几何构成，现代平面设计",
    },
  ],
  [
    {
      title: "角色设定",
      hint: "赛博朋克医生，义体细节，三视图",
      prompt: "赛博朋克风格的女性医生，机械义体和发光纹路，冷静神情，角色设定三视图，细节丰富",
    },
    {
      title: "室内空间",
      hint: "日式庭院，午后光线，木质长廊",
      prompt: "安静的日式庭院，木质长廊，午后斑驳的光线，绿植与石灯笼，建筑摄影",
    },
    {
      title: "美食",
      hint: "热气腾腾的拉面，近距离特写",
      prompt: "一碗热气腾腾的豚骨拉面，溏心蛋与叉烧，蒸汽升腾，木质吧台，暖光美食摄影",
    },
    {
      title: "幻想生物",
      hint: "水晶鹿，森林晨雾，神秘氛围",
      prompt: "由水晶构成的鹿，站在晨雾弥漫的森林中，微光折射，神秘幻想插画",
    },
    {
      title: "服装设计",
      hint: "未来主义礼服，金属与丝绸",
      prompt: "未来主义高级定制礼服，金属质感与流动丝绸结合，秀场灯光，时尚服装设计",
    },
    {
      title: "电影镜头",
      hint: "雨夜车窗，霓虹倒影，中景",
      prompt: "雨夜出租车窗外，霓虹灯倒影在玻璃上，中景构图，电影镜头，浅景深",
    },
  ],
];

// previousFocus 在打开时记录；应用空间与两处选择器在启动时挂载。
export const drawState = {
  inspirationIndex: 0,
  messages: [],
  busy: false,
  streaming: null,
  streamNodes: null,
  previousFocus: null,
  candidates: [],
  imagePicker: null,
  stylePicker: null,
};

function toolHistoryText(call) {
  const args = call?.arguments ?? {};
  const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
  return `[工具 ${call.name}：${prompt}]`;
}

export function historyText(item) {
  const text = typeof item.history === "string" && item.history !== ""
    ? item.history
    : item.result === undefined
      ? item.content ?? ""
      : [
        item.result.reply ?? "",
        ...(Array.isArray(item.result.toolCalls)
          ? item.result.toolCalls.map(toolHistoryText).filter((value) => value !== "")
          : []),
        ...(Array.isArray(item.result.readSteps)
          ? item.result.readSteps.map((step) => `[读取 ${step.path ?? ""}${step.error === undefined ? "" : "：失败"}]`)
          : []),
      ].filter((value) => value !== "").join("\n");
  return text.replace(/\[工具 ([A-Za-z0-9_-]+) · [^：]+：/g, "[工具 $1：");
}

export function persistChat() {
  const saved = drawState.messages
    .slice(-40)
    .map((item) => {
      const content = item.result?.reply ?? item.content ?? "";
      const history = historyText(item);
      if (content === "" && history === "") {
        return null;
      }
      return {
        role: item.role,
        content: content.slice(0, 12000),
        history: history.slice(0, 16000),
        ...(item.result?.reasoning === undefined ? {} : { reasoning: item.result.reasoning.slice(0, 16000) }),
        ...(Array.isArray(item.result?.webSteps) ? { webSteps: item.result.webSteps } : {}),
        ...(Array.isArray(item.result?.readSteps) ? { readSteps: item.result.readSteps } : {}),
      };
    })
    .filter((item) => item !== null);
  try {
    writeStored(CHAT_KEY, saved);
  } catch {
    removeStored(CHAT_KEY);
  }
}

export function restoreChat() {
  const saved = readStored(CHAT_KEY);
  if (!Array.isArray(saved)) {
    return;
  }
  drawState.messages = saved
    .filter((item) => item !== null && typeof item === "object" && (item.role === "user" || item.role === "assistant"))
    .map((item) => {
      const content = typeof item.content === "string" ? item.content : "";
      const history = typeof item.history === "string" ? item.history : content;
      if (item.role === "user") {
        return { role: "user", content, history };
      }
      return {
        role: "assistant",
        content,
        history,
        result: {
          reply: content,
          toolCalls: [],
          ...(typeof item.reasoning === "string" && item.reasoning !== "" ? { reasoning: item.reasoning } : {}),
          ...(Array.isArray(item.webSteps) ? { webSteps: item.webSteps } : {}),
          ...(Array.isArray(item.readSteps) ? { readSteps: item.readSteps } : {}),
        },
      };
    });
}

export function revokeMessageMedia() {
  for (const item of drawState.messages) {
    if (!Array.isArray(item.media)) {
      continue;
    }
    for (const media of item.media) {
      URL.revokeObjectURL(media.url);
    }
  }
}
