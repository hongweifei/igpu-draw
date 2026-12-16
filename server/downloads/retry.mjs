// 下载重试执行器：根据持久化的重试信息重新创建下载任务执行函数。

import { validatorFor } from "../core/safetensors.mjs";
import { downloadFromMirrors } from "./transfer.mjs";

export function retryRunner(task) {
  const retry = task.retry;
  if (retry === null || retry.kind !== "download" || typeof retry.url !== "string" || retry.url === "") {
    return null;
  }
  return async (ctx) => {
    ctx.setPausable(true);
    ctx.setCancellable(true);
    ctx.setRetryable(true);
    ctx.report({ phase: "下载模型", detail: task.detail === "" ? retry.url : task.detail });
    const validate = validatorFor(task.target);
    await downloadFromMirrors(ctx, {
      urls: Array.isArray(retry.urls) && retry.urls.length > 0 ? retry.urls : [retry.url],
      target: task.target,
      expectedSha256: typeof retry.sha256 === "string" && retry.sha256 !== "" ? retry.sha256 : null,
      expectedBytes: Number(retry.bytes) || 0,
      validate,
      reuseExisting: true,
    });
    return retry.result ?? null;
  };
}
