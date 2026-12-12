// 本地推理服务的就绪等待。

import { sleep } from "../core/util.mjs";

// 轮询服务直到探测结果有效；返回探测值，超时或取消时抛出带标签的错误。
export async function waitForServer({
  label,
  probe,
  timeoutMs,
  intervalMs,
  cancelled = null,
  onCancel = null,
  cancelMessage = "启动已停止",
  timeoutMessage = null,
}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cancelled !== null && cancelled()) {
      onCancel?.();
      throw new Error(cancelMessage);
    }
    const value = await probe();
    if (value !== null && value !== false) {
      return value;
    }
    await sleep(intervalMs);
  }
  throw new Error(timeoutMessage ?? `${label} 在规定时间内没有就绪`);
}
