// 登录、注册、初始化与退出。账号会话决定后续 API 的用户与环境范围。

import {
  authView,
  clearCookie,
  login,
  logout,
  registerAccount,
  scopeCookie,
  sessionCookie,
  sessionCookieName,
  setupAccount,
} from "../core/auth.mjs";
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
  get(/^\/api\/auth\/me$/, (match, request) => authView(request)),
  postJson(/^\/api\/auth\/setup$/, async (body, { response }) => {
    const result = await setupAccount(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }),
  postJson(/^\/api\/auth\/register$/, async (body, { response }) => {
    const result = await registerAccount(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }),
  postJson(/^\/api\/auth\/login$/, async (body, { response }) => {
    const result = await login(body.name, body.password);
    response.setHeader("Set-Cookie", sessionHeaders(result));
    return resultView(result);
  }),
  postJson(/^\/api\/auth\/logout$/, async (body, { request, response }) => {
    await logout(request);
    response.setHeader("Set-Cookie", [
      clearCookie(sessionCookieName()),
      clearCookie("igpu_scope"),
    ]);
    return { authenticated: false };
  }),
];
