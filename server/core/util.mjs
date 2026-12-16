// 通用小工具：文本清洗、引号去除、休眠与随机种子。

export function cleanText(value, maximum = 200) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export function unquote(value) {
  const text = String(value ?? "").trim();
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
      return text.slice(1, -1);
    }
  }
  return text;
}

export function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export function timeoutSignal(timeoutMs, signal = null) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal === null || signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

export function randomSeed() {
  return Math.floor(Math.random() * 2147483648);
}
