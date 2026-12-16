// 网关设置：始终启用、自动路由、可随时查看的令牌与调用示例。

import { getJson } from "../core/api.js";
import { el } from "../core/dom.js";
import { create } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";
import { buildExampleCard, buildMcpCard } from "./examples.js";
import { buildModelsCard } from "./routes.js";
import { buildKeyCard } from "./tokens.js";
import { BASE_URL, setGatewayStatus } from "./util.js";

let view = null;
const revealed = new Set();

function render() {
  if (view === null) {
    el.gatewayBody.replaceChildren(create("p", "hint", "正在读取网关配置…"));
    return;
  }
  const scroll = el.gatewayBody.scrollTop;
  el.gatewayBody.replaceChildren();

  const intro = create("section", "gateway-intro");
  const state = create("p", "gateway-base");
  state.append(create("span", "field-label", "网关状态"), create("span", "gateway-enabled", "始终启用"));
  intro.append(state);
  const base = create("p", "gateway-base");
  base.append(create("span", "field-label", "接口地址"), create("code", "", BASE_URL));
  intro.append(base);
  intro.append(create("p", "hint", "对外接口使用 OpenAI 兼容结构；请求头需要 Authorization: Bearer <网关令牌>。"));
  el.gatewayBody.append(
    intro,
    buildKeyCard(view, revealed, { render }),
    buildMcpCard(),
    buildModelsCard(view, { render }),
    buildExampleCard(view),
  );

  el.gatewayBody.scrollTop = scroll;
  const enabledCount = view.models.filter((model) => model.enabled !== false).length;
  const active = view.activeNode?.name ?? "本机节点";
  setGatewayStatus(`${enabledCount} / ${view.models.length} 条路由启用 · 默认节点 ${active} · 网关始终启用`);
}

async function loadGateway() {
  setGatewayStatus("正在读取网关配置…");
  try {
    view = await getJson("/api/gateway");
    render();
  } catch (error) {
    setGatewayStatus(`读取网关配置失败：${error.message}`);
    el.gatewayBody.replaceChildren(create("p", "hint", "网关配置读取失败。"));
  }
}

export function startGatewaySettings() {
  el.gatewayRefresh.addEventListener("click", () => void loadGateway());
  registerSettingsSection("gateway", () => void loadGateway());
  render();
}
