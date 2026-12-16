// 网关调用示例：MCP 服务地址与 OpenAI 兼容请求示例。

import { create, makeButton } from "../core/ui.js";
import { BASE_URL, copyValue } from "./util.js";

export function buildMcpCard() {
  const card = create("section", "gateway-example");
  const head = create("div", "resource-heading");
  head.append(create("h3", "", "MCP 服务"));
  head.append(create("span", "hint", "Streamable HTTP；使用网关令牌作为 Bearer"));
  card.append(head);
  const base = create("p", "gateway-base");
  base.append(create("span", "field-label", "MCP 地址"), create("code", "", `${window.location.origin}/mcp`));
  base.append(makeButton("复制", "ghost tiny", () => {
    void copyValue(`${window.location.origin}/mcp`, "MCP 地址已复制");
  }));
  card.append(base);
  const code = create("pre", "gateway-code");
  code.textContent = JSON.stringify({
    mcpServers: {
      "igpu-draw": {
        type: "http",
        url: `${window.location.origin}/mcp`,
        headers: { Authorization: "Bearer <网关令牌>" },
      },
    },
  }, null, 2);
  card.append(code);
  card.append(create("p", "hint", "也可以用 node server/mcp/stdio.mjs --token <网关令牌> 通过标准输入输出转发到本机 MCP 服务。"));
  return card;
}

export function buildExampleCard(view) {
  const card = create("section", "gateway-example");
  const head = create("div", "resource-heading");
  head.append(create("h3", "", "调用示例"));
  head.append(create("span", "hint", "使用任意网关令牌调用自动路由"));
  card.append(head);
  const activeModels = view.models.filter((model) => model.enabled !== false);
  const image = activeModels.find((model) => model.target === "node" && model.nodeId === view.activeNode?.id && model.output.includes("image"))
    ?? activeModels.find((model) => model.target === "node" && model.output.includes("image"))
    ?? activeModels.find((model) => model.output.includes("image"));
  const code = create("pre", "gateway-code");
  if (image !== undefined) {
    const loras = image.target === "node" && image.loraLimit > 0
      ? ', "loras": [{"file": "style/my-lora.safetensors", "weight": 0.8}]'
      : "";
    code.textContent = `curl ${BASE_URL}/images/generations \\
  -H "Authorization: Bearer <网关令牌>" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${image.id}", "prompt": "a quiet room"${loras}}'`;
  } else {
    const text = activeModels.find((model) => model.output.includes("text"));
    code.textContent = `curl ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer <网关令牌>" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${text?.id ?? "<模型标识>"}", "messages": [{"role": "user", "content": "你好"}]}'`;
  }
  card.append(code);
  return card;
}
