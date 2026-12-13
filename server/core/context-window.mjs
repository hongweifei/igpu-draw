// 在线模型的上下文窗口边界，供配置校验与助手预算共用。

export const MIN_CONTEXT_WINDOW = 4096;
export const MAX_CONTEXT_WINDOW = 2000000;
export const DEFAULT_CONTEXT_WINDOW = 32768;

export function clampContextWindow(value) {
  return Math.max(MIN_CONTEXT_WINDOW, Math.min(MAX_CONTEXT_WINDOW, Math.round(Number(value))));
}
