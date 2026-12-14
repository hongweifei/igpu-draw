// 下载申请：成员提交模型与 LoRA 下载需求，管理员审批后进入下载队列。

import { getJson, postJson } from "./api.js";

export function submitDownloadRequest(body) {
  return postJson("/api/download-requests", body);
}

export function listDownloadRequests(all = false) {
  return getJson(`/api/download-requests${all ? "?all=1" : ""}`);
}
