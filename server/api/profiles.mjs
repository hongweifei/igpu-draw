// 用户与环境：切换当前内容范围，管理本机用户和环境列表。

import { createEnvironment, createUser, currentScope, profilesView, selectScope } from "../core/scopes.mjs";
import { get, postJson } from "./define.mjs";

function selectCookie(scope) {
  return `igpu_scope=${encodeURIComponent(`${scope.userId}/${scope.environmentId}`)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export const routes = [
  get(/^\/api\/profiles$/, () => profilesView(currentScope())),
  postJson(/^\/api\/profiles\/select$/, (body, { response }) => {
    const scope = selectScope(body.userId, body.environmentId);
    response.setHeader("Set-Cookie", selectCookie(scope));
    return profilesView(scope);
  }),
  postJson(/^\/api\/profiles\/users$/, async (body) => {
    const created = await createUser(body.name);
    return { ...profilesView(currentScope()), created };
  }),
  postJson(/^\/api\/profiles\/environments$/, async (body) => {
    const userId = typeof body.userId === "string" && body.userId !== "" ? body.userId : currentScope().userId;
    const created = await createEnvironment(userId, body.name);
    return { ...profilesView(currentScope()), created };
  }),
];
