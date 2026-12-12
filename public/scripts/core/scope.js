// 当前用户与环境：来自服务端 Cookie，用于隔离浏览器本地设置。

const COOKIE_NAME = "igpu_scope";
const DEFAULT_SCOPE = "local/default";

export function activeScope() {
  const item = document.cookie
    .split(";")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${COOKIE_NAME}=`));
  if (item === undefined) {
    return DEFAULT_SCOPE;
  }
  try {
    return decodeURIComponent(item.slice(COOKIE_NAME.length + 1)) || DEFAULT_SCOPE;
  } catch {
    return DEFAULT_SCOPE;
  }
}

export function scopeStorageKey(key) {
  const scope = activeScope();
  return scope === DEFAULT_SCOPE ? key : `${key}@${scope}`;
}
