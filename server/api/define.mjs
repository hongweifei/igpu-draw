// API 路由的统一定义。
//
// GET 与无需请求体的 POST 直接登记处理函数；需要 JSON 请求体的 POST 由
// postJson 统一解析，领域路由只关心业务参数，不再重复编写请求体处理代码。

import { readJsonBody } from "../core/http.mjs";

function route(method, pattern, handle) {
  return { method, pattern, handle };
}

export function get(pattern, handle) {
  return route("GET", pattern, handle);
}

export function post(pattern, handle) {
  return route("POST", pattern, handle);
}

export function postJson(pattern, handle) {
  return post(pattern, async (match, request, url, response) => {
    const body = await readJsonBody(request);
    return handle(body, { match, request, url, response });
  });
}
