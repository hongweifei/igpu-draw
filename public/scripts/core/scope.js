// 当前用户与环境：来自服务端 Cookie，用于隔离浏览器本地设置。

const COOKIE_NAME = "igpu_scope";
const DEFAULT_SCOPE = "local/default";
const LEGACY_KEYS = [
  "igpu-draw-settings",
  "igpu-draw-assistant",
  "igpu-draw-theme",
  "igpu-draw-model-settings",
  "igpu-draw-result-nsfw-mode",
  "igpu-draw-private-pin",
  "igpu-draw-status",
];

function migrateLegacyStorage() {
  for (const key of LEGACY_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (value === null) {
        continue;
      }
      const scoped = `${key}@${DEFAULT_SCOPE}`;
      if (localStorage.getItem(scoped) === null) {
        localStorage.setItem(scoped, value);
      }
      localStorage.removeItem(key);
    } catch {
      return;
    }
  }
}

migrateLegacyStorage();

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
  return `${key}@${activeScope()}`;
}
