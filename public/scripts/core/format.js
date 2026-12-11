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
