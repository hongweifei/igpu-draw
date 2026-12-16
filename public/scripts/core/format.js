// 前端共用的数值格式化。

export function formatBytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = number;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit <= 1 ? 0 : 1)} ${units[unit]}`;
}

// Civitai 接口以 KB 报告文件大小。
export function formatSizeKB(sizeKB) {
  if (typeof sizeKB !== "number" || sizeKB <= 0) {
    return "";
  }
  return formatBytes(sizeKB * 1024);
}

export function formatCount(value) {
  const number = Number(value) || 0;
  if (number >= 1000000) {
    return `${(number / 1000000).toFixed(1)}M`;
  }
  if (number >= 1000) {
    return `${(number / 1000).toFixed(1)}K`;
  }
  return String(number);
}

// 服务端时间戳统一按中文本地时间显示；无效值返回空字符串。
export function formatDateTime(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN");
}

export function formatDate(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
}

// 生成耗时统一以秒显示，缺失或无效值返回空字符串。
export function formatSeconds(milliseconds) {
  const seconds = Number(milliseconds) / 1000;
  return Number.isFinite(seconds) ? `${seconds.toFixed(1)} 秒` : "";
}
