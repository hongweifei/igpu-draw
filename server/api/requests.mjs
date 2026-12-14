// 下载申请接口：成员提交与取消自己的申请，管理员查看全部并审批。

import { isAdmin, requestIdentity } from "../core/auth.mjs";
import { approveRequest, cancelRequest, listRequests, rejectRequest, submitRequest } from "../requests/index.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/download-requests$/, (match, request, url) => {
    const identity = requestIdentity(request);
    const all = isAdmin(identity.user) && url.searchParams.get("all") === "1";
    return { items: listRequests({ all }) };
  }),
  postJson(/^\/api\/download-requests$/, (body) => submitRequest(body)),
  postJson(/^\/api\/download-requests\/cancel$/, (body) => cancelRequest(body.id)),
  postJson(/^\/api\/download-requests\/approve$/, (body, { request }) => {
    return approveRequest(requestIdentity(request).user.id, body.id);
  }, { admin: true }),
  postJson(/^\/api\/download-requests\/reject$/, (body, { request }) => {
    return rejectRequest(requestIdentity(request).user.id, body.id, body.note);
  }, { admin: true }),
];
