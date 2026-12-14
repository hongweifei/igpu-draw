// 登录、注册、初始化、修改密码与退出。
//
// 账号会话决定后续 API 的用户与环境范围；首个初始化账号自动成为管理员。

import {
  authView,
  clearCookie,
  login,
  logout,
  registerAccount,
  requestIdentity,
  scopeCookie,
  sessionCookie,
  sessionCookieName,
  setupAccount,
} from "../core/auth.mjs";
import { changeOwnPassword } from "../accounts/index.mjs";
import { get, postJson } from "./define.mjs";

function sessionHeaders(result) {
  return [
    sessionCookie(result.token),
    scopeCookie(result.scope),
  ];
}

function resultView(result) {
  return authView({ headers: { cookie: `${sessionCookieName()}=${encodeURIComponent(result.token)}` } });
}

export const routes = [
  get(/^\/api\/auth\/me$/, (match, request) => authView(request), { public: true }),
  postJson(/^\/api\/auth\/setup$/, async (body, { response }) => {
    const result = await setupAccount(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }, { public: true }),
  postJson(/^\/api\/auth\/register$/, async (body, { response }) => {
    const result = await registerAccount(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }, { public: true }),
  postJson(/^\/api\/auth\/login$/, async (body, { response }) => {
    const result = await login(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }, { public: true }),
  postJson(/^\/api\/auth\/logout$/, async (body, { request, response }) => {
    await logout(request);
    response.setHeader("Set-Cookie", [
      clearCookie(sessionCookieName()),
      clearCookie("igpu_scope"),
    ]);
    return { authenticated: false };
  }, { public: true }),
  postJson(/^\/api\/auth\/password$/, async (body, { request, response }) => {
    const identity = requestIdentity(request);
    const result = await changeOwnPassword(identity.user.id, body.currentPassword, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }),
];
