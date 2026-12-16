// AI 帮画：共享状态、灵感卡片常量与聊天记录持久化。

import { CHAT_KEY, readStored, removeStored, writeStored } from "../core/store.js";
import { actionDetail, actionLabel } from "./actions/labels.js";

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

function clipped(value, maximum) {
  const text = typeof value === "string" ? value : "";
  return text.length <= maximum ? text : `${text.slice(0, maximum)}…`;
}

function actionHistoryText(action) {
  const label = actionLabel(action);
  const detail = actionDetail(action);
  const head = `[操作 ${label}${detail === "" ? "" : `：${detail}`}]`;
  const execution = action?.execution;
  if (execution === undefined || execution === null) {
    return head;
  }
  if (execution.status === "ok") {
    return `${head} 已完成：${clipped(execution.message, 300)}`;
  }
  if (execution.status === "error") {
    return `${head} 失败：${clipped(execution.message, 300)}`;
  }
  if (execution.status === "cancelled") {
    return `${head} 已取消`;
  }
  if (execution.status === "awaiting") {
    return `${head} 等待用户确认：${clipped(execution.message, 300)}`;
  }
  return `${head} 执行中：${clipped(execution.message ?? "", 300)}`;
}

function libraryHistoryText(step) {
  const query = typeof step.query === "string" && step.query !== "" ? `“${clipped(step.query, 60)}”` : "";
  if (typeof step.error === "string" && step.error !== "") {
    return `[查询内容库${query}失败：${clipped(step.error, 120)}]`;
  }
  return `[查询内容库${query}：共 ${Number(step.total) || 0} 条匹配]`;
}

export function historyText(item) {
  if (typeof item.history === "string" && item.history !== "") {
    return item.history;
  }
  if (item.result === undefined) {
    return item.content ?? "";
  }
  const result = item.result;
  const parts = [result.reply ?? ""];
  for (const action of Array.isArray(result.actions) ? result.actions : []) {
    parts.push(actionHistoryText(action));
  }
  for (const step of Array.isArray(result.librarySteps) ? result.librarySteps : []) {
    parts.push(libraryHistoryText(step));
  }
  for (const step of Array.isArray(result.readSteps) ? result.readSteps : []) {
    parts.push(`[读取 ${step.path ?? ""}${step.error === undefined ? "" : "：失败"}]`);
  }
  return parts.filter((value) => value !== "").join("\n");
}

function cleanArguments(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  try {
    const text = JSON.stringify(value);
    if (text.length > 8000) {
      return {};
    }
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function cleanExecution(value) {
  if (value === null || typeof value !== "object") {
    return { status: "error", message: "执行状态缺失" };
  }
  const status = ["running", "ok", "error", "awaiting", "cancelled"].includes(value.status)
    ? value.status
    : "error";
  const execution = {
    status,
    message: clipped(typeof value.message === "string" ? value.message : "", 1000),
  };
  if (Array.isArray(value.details)) {
    const details = value.details
      .filter((item) => typeof item === "string" && item !== "")
      .slice(0, 12)
      .map((item) => clipped(item, 240));
    if (details.length > 0) {
      execution.details = details;
    }
  }
  if (typeof value.confirmLabel === "string" && value.confirmLabel !== "") {
    execution.confirmLabel = clipped(value.confirmLabel, 30);
  }
  if (typeof value.cancelLabel === "string" && value.cancelLabel !== "") {
    execution.cancelLabel = clipped(value.cancelLabel, 30);
  }
  if (value.danger === true) {
    execution.danger = true;
  }
  return execution;
}

function cleanAction(value) {
  if (value === null || typeof value !== "object" || typeof value.name !== "string" || value.name === "") {
    return null;
  }
  const action = {
    id: typeof value.id === "string" ? clipped(value.id, 80) : "",
    name: value.name,
    label: typeof value.label === "string" ? clipped(value.label, 60) : "",
    arguments: cleanArguments(value.arguments),
  };
  if (typeof value.error === "string" && value.error !== "") {
    action.error = clipped(value.error, 600);
  }
  if (value.execution !== undefined) {
    action.execution = cleanExecution(value.execution);
  }
  return action;
}

function cleanLibrarySteps(value) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const steps = value
    .filter((step) => step !== null && typeof step === "object")
    .slice(0, 8)
    .map((step) => ({
      type: "library",
      query: clipped(typeof step.query === "string" ? step.query : "", 120),
      total: Number.isFinite(Number(step.total)) ? Number(step.total) : 0,
      count: Number.isFinite(Number(step.count)) ? Number(step.count) : 0,
      ...(typeof step.error === "string" && step.error !== "" ? { error: clipped(step.error, 400) } : {}),
    }));
  return steps.length > 0 ? steps : undefined;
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
      const actions = Array.isArray(item.result?.actions)
        ? item.result.actions.map(cleanAction).filter((action) => action !== null)
        : [];
      const librarySteps = cleanLibrarySteps(item.result?.librarySteps);
      return {
        role: item.role,
        content: clipped(content, 12000),
        history: clipped(history, 16000),
        ...(item.result?.reasoning === undefined ? {} : { reasoning: clipped(item.result.reasoning, 16000) }),
        ...(actions.length > 0 ? { actions } : {}),
        ...(Array.isArray(item.result?.webSteps) ? { webSteps: item.result.webSteps.slice(0, 8) } : {}),
        ...(Array.isArray(item.result?.readSteps) ? { readSteps: item.result.readSteps.slice(0, 8) } : {}),
        ...(librarySteps === undefined ? {} : { librarySteps }),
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
      const actions = Array.isArray(item.actions)
        ? item.actions.map(cleanAction).filter((action) => action !== null)
        : [];
      for (const action of actions) {
        if (action.execution?.status === "running") {
          action.execution = { status: "error", message: "上次执行被中断，请重新发起" };
        }
      }
      return {
        role: "assistant",
        content,
        history,
        result: {
          reply: content,
          actions,
          ...(typeof item.reasoning === "string" && item.reasoning !== "" ? { reasoning: item.reasoning } : {}),
          ...(Array.isArray(item.webSteps) ? { webSteps: item.webSteps } : {}),
          ...(Array.isArray(item.readSteps) ? { readSteps: item.readSteps } : {}),
          ...(Array.isArray(item.librarySteps) ? { librarySteps: item.librarySteps } : {}),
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
