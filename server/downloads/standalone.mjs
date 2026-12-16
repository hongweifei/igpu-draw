// 独立文件下载：使用统一下载传输、GitHub 镜像测速与回退，但不进入下载队列。

import { downloadFromMirrors } from "./transfer.mjs";

export async function downloadStandalone(url, target, options = {}) {
  const cleanups = [];
  const controller = new AbortController();
  const signal = options.signal === undefined
    ? controller.signal
    : AbortSignal.any([options.signal, controller.signal]);
  const ctx = {
    signal,
    store: {},
    get cancelled() {
      return false;
    },
    get paused() {
      return false;
    },
    report(update) {
      if (typeof options.onUpdate === "function") {
        options.onUpdate(update);
      }
    },
    update(update) {
      if (typeof options.onUpdate === "function") {
        options.onUpdate(update);
      }
    },
    setCleanup(cleanup) {
      cleanups.push(cleanup);
    },
  };
  try {
    return await downloadFromMirrors(ctx, {
      urls: options.urls ?? [url],
      target,
      expectedSha256: options.expectedSha256 ?? null,
      expectedBytes: Number(options.bytes) || 0,
      reuseExisting: options.reuseExisting !== false,
    });
  } finally {
    for (const cleanup of cleanups.reverse()) {
      await cleanup().catch(() => {});
    }
  }
}
