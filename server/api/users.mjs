// 成员管理接口：管理员查看账号、创建账号、调整角色、停用账号与删除账号。

import {
  createAccount,
  deleteAccount,
  listAccounts,
  resetAccountPassword,
  setAccountDisabled,
  setAccountRole,
} from "../accounts/index.mjs";
import { requestIdentity } from "../core/auth.mjs";
import { get, postJson } from "./define.mjs";

function actingId(request) {
  return requestIdentity(request).user.id;
}

export const routes = [
  get(/^\/api\/users$/, (match, request) => ({
    users: listAccounts(actingId(request)),
  }), { admin: true }),
  postJson(/^\/api\/users\/create$/, async (body, { request }) => ({
    user: await createAccount(body.name, body.password, body.role),
  }), { admin: true }),
  postJson(/^\/api\/users\/role$/, (body, { request }) => ({
    user: setAccountRole(actingId(request), body.id, body.role),
  }), { admin: true }),
  postJson(/^\/api\/users\/disabled$/, (body, { request }) => ({
    user: setAccountDisabled(actingId(request), body.id, body.disabled),
  }), { admin: true }),
  postJson(/^\/api\/users\/password$/, async (body, { request }) => ({
    user: await resetAccountPassword(actingId(request), body.id, body.password),
  }), { admin: true }),
  postJson(/^\/api\/users\/delete$/, async (body, { request }) => deleteAccount(
    actingId(request),
    body.id,
  ), { admin: true }),
];
