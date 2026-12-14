// API 路由的统一定义。
//
// GET 与无需请求体的 POST 直接登记处理函数；需要 JSON 请求体的 POST 由
// postJson 统一解析，领域路由只关心业务参数，不再重复编写请求体处理代码。
// 路由选项声明访问范围：public 允许未登录访问，admin 只允许管理员访问。

import { readJsonBody } from "../core/http.mjs";

function route(method, pattern, handle, options = {}) {
  return {
    method,
    pattern,
    handle,
    public: options.public === true,
    adminOnly: options.admin === true,
  };
}

export function get(pattern, handle, options = {}) {
  return route("GET", pattern, handle, options);
}

export function post(pattern, handle, options = {}) {
  return route("POST", pattern, handle, options);
}

export function postJson(pattern, handle, options = {}) {
  return post(pattern, async (match, request, url, response) => {
    const body = await readJsonBody(request);
    return handle(body, { match, request, url, response });
  }, options);
}
