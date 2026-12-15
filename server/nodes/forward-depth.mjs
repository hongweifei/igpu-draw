// 节点转发深度限制：限制节点链路嵌套与刷新递归的可达层数。

export const MAX_NODE_FORWARD_DEPTH = 3;

export function clampForwardDepth(value, fallback = MAX_NODE_FORWARD_DEPTH) {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(MAX_NODE_FORWARD_DEPTH, Math.max(0, Math.floor(number)));
}
