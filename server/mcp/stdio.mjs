// MCP stdio 桥接：把标准输入输出上的 JSON-RPC 转发到本机 /mcp HTTP 端点。
//
// 使用 --token 指定网关令牌；服务地址可用 --url 覆盖，默认
// http://127.0.0.1:8765/mcp。

import readline from "node:readline";

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return "";
  }
  return typeof process.argv[index + 1] === "string" ? process.argv[index + 1].trim() : "";
}

const token = argument("--token");
if (token === "") {
  console.error("需要使用 --token 指定网关令牌");
  process.exit(2);
}
const url = argument("--url") || "http://127.0.0.1:8765/mcp";
let session = "";
let chain = Promise.resolve();

function write(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function failure(message, id = null, code = -32000) {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}

async function relay(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    failure("标准输入不是合法的 JSON", null, -32700);
    return;
  }
  const id = message !== null && typeof message === "object" && Object.hasOwn(message, "id")
    ? message.id
    : null;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`,
  };
  if (session !== "") {
    headers["mcp-session-id"] = session;
  }
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
    });
  } catch (error) {
    if (id !== null) {
      failure(`无法连接 MCP 服务：${error.message}`, id);
    }
    return;
  }
  const nextSession = response.headers.get("mcp-session-id");
  if (nextSession !== null && nextSession !== "") {
    session = nextSession;
  }
  if (response.status === 202) {
    return;
  }
  const text = await response.text();
  if (text !== "") {
    process.stdout.write(`${text}\n`);
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed === "") {
    return;
  }
  chain = chain.then(() => relay(trimmed)).catch((error) => {
    process.stderr.write(`MCP 桥接错误：${error.message}\n`);
  });
});
input.on("close", () => {
  chain.finally(() => process.exit(0));
});
