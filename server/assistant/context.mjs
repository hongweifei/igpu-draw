// 助手上下文预算：按字符估算 token，优先保留最近消息。
//
// 这里不依赖具体分词器，中文按一字一个 token、其他字符按四分之一估算；
// 预算为输出、工具描述与安全余量预留空间，避免请求超过模型上下文窗口。

export const DEFAULT_CONTEXT_WINDOW = 32768;
const MIN_CONTEXT_WINDOW = 4096;
const MAX_CONTEXT_WINDOW = 2000000;
const OUTPUT_RESERVE = 1200;
const TOOL_OVERHEAD = 1200;
const SAFETY_MARGIN = 512;
const MEDIA_TOKENS = 1000;

export function contextWindowOf(model) {
  const value = Math.round(Number(model?.contextWindow));
  if (!Number.isFinite(value)) {
    return DEFAULT_CONTEXT_WINDOW;
  }
  return Math.max(MIN_CONTEXT_WINDOW, Math.min(MAX_CONTEXT_WINDOW, value));
}

export function estimateTokens(value) {
  const text = typeof value === "string" ? value : "";
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code >= 0x2e80 && code <= 0x9fff || code >= 0xf900 && code <= 0xfaff || code >= 0xff00 && code <= 0xffef) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk + other / 4);
}

function messageTokens(message) {
  return estimateTokens(message.content) + 6;
}

export function fitHistory({ history, system, description, mediaCount, model }) {
  const limit = contextWindowOf(model);
  const fixed = estimateTokens(system)
    + estimateTokens(description)
    + mediaCount * MEDIA_TOKENS
    + OUTPUT_RESERVE
    + TOOL_OVERHEAD
    + SAFETY_MARGIN;
  let available = limit - fixed;
  const selected = [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    const cost = messageTokens(message);
    if (cost > available) {
      break;
    }
    selected.push(message);
    available -= cost;
  }
  selected.reverse();
  const used = fixed + selected.reduce((sum, message) => sum + messageTokens(message), 0);
  return {
    history: selected,
    usage: {
      limit,
      used: Math.max(0, Math.min(limit, used)),
      historyMessages: selected.length,
      droppedMessages: history.length - selected.length,
      overBudget: fixed >= limit,
    },
  };
}
