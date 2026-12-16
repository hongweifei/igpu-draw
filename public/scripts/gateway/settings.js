// 网关设置：始终启用、自动路由、可随时查看的令牌与调用示例。

import { getJson, postJson } from "../core/api.js";
import { isAdmin } from "../core/session.js";
import { formatCount } from "../core/format.js";
import { el } from "../core/dom.js";
import { create, makeButton } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";

const BASE_URL = `${window.location.origin}/v1`;
const LABELS = { text: "文本", image: "图片", video: "视频" };

let view = null;
const revealed = new Set();

function legacyCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.inset = "0 auto auto -9999px";
  document.body.append(area);
  area.focus();
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } finally {
    area.remove();
  }
  if (!copied) {
    throw new Error("浏览器禁止写入剪贴板");
  }
}

async function copyText(text) {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 权限被拒绝时退回选区复制。
    }
  }
  legacyCopy(text);
}

async function copyValue(text, message) {
  try {
    await copyText(text);
    el.gatewayStatus.textContent = message;
  } catch (error) {
    el.gatewayStatus.textContent = `复制失败：${error.message}`;
  }
}

function formatDuration(ms) {
  const value = Math.max(0, Number(ms) || 0);
  return value < 1000 ? `${Math.round(value)} 毫秒` : `${(value / 1000).toFixed(1)} 秒`;
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN");
}

function usageText(stats) {
  const parts = [];
  if (stats.totalTokens > 0) {
    parts.push(`${formatCount(stats.totalTokens)} tokens`);
  }
  if (stats.mediaCount > 0) {
    parts.push(`${formatCount(stats.mediaCount)} 个媒体`);
  }
  return parts.join(" · ");
}

function capability(model) {
  const input = model.input.map((item) => LABELS[item] ?? item).join("、");
  const output = model.output.map((item) => LABELS[item] ?? item).join("、");
  return `输入 ${input} · 输出 ${output}`;
}

function keyCard() {
  const card = create("section", "online-provider gateway-keys");
  const head = create("div", "online-provider-head");
  head.append(create("strong", "", "网关令牌"));
  head.append(create("span", "hint", "令牌权限等同于当前账号，完整值可以随时查看"));
  card.append(head);

  const form = create("div", "gateway-key-add");
  const input = create("input");
  input.placeholder = "令牌名称，例如 Open WebUI";
  const add = makeButton("新增令牌", "primary small", async () => {
    add.disabled = true;
    try {
      const result = await postJson("/api/gateway/key", { name: input.value.trim() });
      view.keys = result.keys;
      const created = result.keys.find((key) => key.token === result.token);
      if (created !== undefined) {
        revealed.add(created.id);
      }
      input.value = "";
      render();
      el.gatewayStatus.textContent = "令牌已创建";
    } catch (error) {
      el.gatewayStatus.textContent = `新增令牌失败：${error.message}`;
    } finally {
      add.disabled = false;
    }
  });
  form.append(input, add);
  card.append(form);

  if (view.keys.length === 0) {
    card.append(create("p", "hint", "尚未创建网关令牌。"));
  } else {
    const list = create("div", "gateway-key-list");
    for (const key of view.keys) {
      const row = create("div", "gateway-key");
      const main = create("div", "gateway-key-main");
      const copy = create("div", "gateway-key-copy");
      copy.append(
        create("strong", "", key.name),
        create("code", "", `${key.prefix}…`),
        create("span", "hint", key.lastUsedAt === null ? "尚未使用" : `最近使用 ${new Date(key.lastUsedAt).toLocaleString()}`),
      );
      main.append(copy);

      const actions = create("div", "gateway-key-actions");
      const reveal = makeButton(revealed.has(key.id) ? "隐藏" : "查看", "ghost tiny", () => {
        if (revealed.has(key.id)) {
          revealed.delete(key.id);
        } else {
          revealed.add(key.id);
        }
        render();
      });
      const copyToken = makeButton("复制", "ghost tiny", () => {
        void copyValue(key.token, "令牌已复制");
      });
      actions.append(reveal, copyToken);
      const rotate = makeButton("重新生成", "ghost tiny", async () => {
        if (!window.confirm(`重新生成令牌「${key.name}」？旧令牌会立即失效。`)) {
          return;
        }
        rotate.disabled = true;
        try {
          const result = await postJson("/api/gateway/key/rotate", { id: key.id });
          view.keys = result.keys;
          revealed.add(key.id);
          render();
          el.gatewayStatus.textContent = "令牌已重新生成";
        } catch (error) {
          rotate.disabled = false;
          el.gatewayStatus.textContent = `重新生成失败：${error.message}`;
        }
      });
      const remove = makeButton("撤销", "ghost tiny danger-text", async () => {
        if (!window.confirm(`撤销令牌「${key.name}」？`)) {
          return;
        }
        try {
          const result = await postJson("/api/gateway/key/delete", { id: key.id });
          view.keys = result.keys;
          revealed.delete(key.id);
          render();
          el.gatewayStatus.textContent = "令牌已撤销";
        } catch (error) {
          el.gatewayStatus.textContent = `撤销失败：${error.message}`;
        }
      });
      actions.append(rotate, remove);
      main.append(actions);
      row.append(main);

      if (key.token !== "" && revealed.has(key.id)) {
        const tokenRow = create("div", "gateway-key-token");
        const output = create("input");
        output.readOnly = true;
        output.value = key.token;
        tokenRow.append(output);
        row.append(tokenRow);
      }
      list.append(row);
    }
    card.append(list);
  }
  return card;
}

function routeSwitch(label, checked, disabled, title, onChange) {
  const wrapper = create("div", "gateway-switch");
  wrapper.append(create("span", "gateway-switch-label", label));
  const toggle = create("label", "switch");
  toggle.title = title;
  const checkbox = create("input");
  checkbox.type = "checkbox";
  checkbox.checked = checked;
  checkbox.disabled = disabled;
  checkbox.setAttribute("aria-label", title);
  const track = create("span", "switch-track");
  track.append(create("span", "switch-thumb"));
  toggle.append(checkbox, track);
  checkbox.addEventListener("change", () => {
    void onChange(checkbox);
  });
  wrapper.append(toggle);
  return wrapper;
}

function modelRow(model) {
  const row = create("div", "gateway-model");
  const copy = create("div", "gateway-model-copy");
  const head = create("div", "gateway-model-head");
  const ident = create("code", "", model.id);
  const globalEnabled = model.globalEnabled !== false;
  const userEnabled = model.userEnabled !== false;
  const enabled = globalEnabled && userEnabled;
  const state = globalEnabled ? (userEnabled ? "已启用" : "个人关闭") : "全局关闭";
  head.append(
    create("strong", "", model.label),
    ident,
    create("span", enabled ? "gateway-enabled" : "gateway-disabled", state),
  );
  if (model.target === "node" && model.nodeId === view.activeNode?.id) {
    head.append(create("span", "gateway-enabled", "当前节点"));
  }
  copy.append(head);
  const source = model.target === "node"
    ? (model.nodeLocal ? "本机节点" : `远程节点 · ${model.nodeName || model.nodeId || "未知节点"}`)
    : `在线模型 · ${model.provider || "未知供应商"}`;
  copy.append(create("span", "gateway-model-meta", `${source} · ${capability(model)}`));
  if (model.loraLimit > 0) {
    copy.append(create("span", "gateway-model-meta", `支持 ${model.loraLimit} 个 LoRA`));
  }
  if (model.stats === null || model.stats === undefined || model.stats.requests === 0) {
    copy.append(create("span", "gateway-model-stats", "暂无请求"));
  } else {
    const rate = Math.round((model.stats.successes / model.stats.requests) * 100);
    const usage = usageText(model.stats);
    const stats = create(
      "span",
      "gateway-model-stats",
      `请求 ${model.stats.requests} · 成功率 ${rate}% · 平均 ${formatDuration(model.stats.avgMs)} · 最近 ${formatTime(model.stats.lastUsedAt)}${usage === "" ? "" : ` · 用量 ${usage}`}`,
    );
    const details = [];
    if (model.stats.totalTokens > 0) {
      details.push(`提示 ${formatCount(model.stats.promptTokens)} tokens · 生成 ${formatCount(model.stats.completionTokens)} tokens`);
    }
    if (model.stats.lastError) {
      details.push(`最近失败：${model.stats.lastError}`);
    }
    if (details.length > 0) {
      stats.title = details.join(" · ");
    }
    copy.append(stats);
  }
  row.append(copy);

  const switches = create("div", "gateway-model-switches");
  switches.append(routeSwitch(
    "个人",
    userEnabled,
    !globalEnabled,
    !globalEnabled
      ? "该路由尚未由管理员开放"
      : (userEnabled ? `关闭个人路由 ${model.id}` : `启用个人路由 ${model.id}`),
    async (checkbox) => {
      const next = checkbox.checked;
      checkbox.disabled = true;
      try {
        await postJson("/api/gateway/route", { id: model.id, enabled: next });
        model.userEnabled = next;
        model.enabled = next && model.globalEnabled !== false;
        render();
        el.gatewayStatus.textContent = `${next ? "已启用" : "已关闭"}个人路由：${model.id}`;
      } catch (error) {
        checkbox.checked = !next;
        checkbox.disabled = false;
        el.gatewayStatus.textContent = `路由个人开关失败：${error.message}`;
      }
    },
  ));
  if (isAdmin()) {
    switches.append(routeSwitch(
      "全局",
      globalEnabled,
      false,
      globalEnabled ? `全局关闭路由 ${model.id}` : `全局开放路由 ${model.id}`,
      async (checkbox) => {
        const next = checkbox.checked;
        checkbox.disabled = true;
        try {
          await postJson("/api/gateway/route/global", { id: model.id, enabled: next });
          model.globalEnabled = next;
          model.enabled = next && model.userEnabled !== false;
          render();
          el.gatewayStatus.textContent = `${next ? "已全局开放" : "已全局关闭"}路由：${model.id}`;
        } catch (error) {
          checkbox.checked = !next;
          checkbox.disabled = false;
          el.gatewayStatus.textContent = `路由全局开关失败：${error.message}`;
        }
      },
    ));
  }
  row.append(switches);

  const copyId = makeButton("复制标识", "ghost tiny", () => {
    void copyValue(model.id, `已复制：${model.id}`);
  });
  row.append(copyId);
  return row;
}

function mcpCard() {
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

function modelsCard() {
  const card = create("section", "gateway-models");
  const head = create("div", "resource-heading");
  head.append(create("h3", "", "自动路由"));
  head.append(create("span", "hint", isAdmin()
    ? "全局开关决定所有账号是否开放；个人开关只影响当前账号。关闭的路由不参与请求"
    : "管理员未开放的路由不可启用；个人开关只影响当前账号"));
  const enabledCount = view.models.filter((model) => model.enabled !== false).length;
  head.append(create("span", "counter", `${enabledCount} / ${view.models.length}`));
  card.append(head);
  if (view.activeNode !== null && view.activeNode !== undefined) {
    card.append(create(
      "p",
      "gateway-model-summary",
      `默认节点：${view.activeNode.name}。省略 model 时优先使用当前节点上匹配输出类型的路由；显式 model 可以选择其他已授权节点。`,
    ));
  }

  const used = view.models.filter((model) => model.stats !== null && model.stats !== undefined && model.stats.requests > 0);
  if (used.length > 0) {
    const requests = used.reduce((sum, model) => sum + model.stats.requests, 0);
    const successes = used.reduce((sum, model) => sum + model.stats.successes, 0);
    const totalMs = used.reduce((sum, model) => sum + model.stats.totalMs, 0);
    const tokens = used.reduce((sum, model) => sum + model.stats.totalTokens, 0);
    const media = used.reduce((sum, model) => sum + model.stats.mediaCount, 0);
    const usage = [tokens > 0 ? `${formatCount(tokens)} tokens` : "", media > 0 ? `${formatCount(media)} 个媒体` : ""]
      .filter((value) => value !== "")
      .join(" · ");
    const summary = create(
      "p",
      "gateway-model-summary",
      `共 ${requests} 次请求 · 成功率 ${Math.round((successes / requests) * 100)}% · 平均 ${formatDuration(totalMs / requests)}${usage === "" ? "" : ` · 用量 ${usage}`}`,
    );
    card.append(summary);
  }

  if (Array.isArray(view.nodeStats) && view.nodeStats.length > 0) {
    const nodeUsage = create("details", "gateway-node-usage");
    nodeUsage.append(create("summary", "", `节点用量 · ${view.nodeStats.length} 个节点`));
    for (const stat of view.nodeStats) {
      const usage = usageText(stat);
      nodeUsage.append(create(
        "p",
        "gateway-model-stats",
        `${stat.nodeName}：请求 ${stat.requests} · 成功率 ${stat.requests > 0 ? Math.round((stat.successes / stat.requests) * 100) : 0}% · 平均 ${formatDuration(stat.avgMs)}${usage === "" ? "" : ` · 用量 ${usage}`}`,
      ));
    }
    card.append(nodeUsage);
  }

  if (view.models.length === 0) {
    card.append(create("p", "hint", "还没有可用的在线模型或计算节点上的模型。配置在线模型或在计算节点上准备模型后会自动出现。"));
    return card;
  }
  for (const group of [
    { target: "node", label: "计算节点" },
    { target: "online", label: "在线模型" },
  ]) {
    const models = view.models.filter((model) => model.target === group.target);
    if (models.length === 0) {
      continue;
    }
    const section = create("div", "gateway-model-group");
    section.append(create("span", "gateway-model-group-title", `${group.label} · ${models.length}`));
    for (const model of models) {
      section.append(modelRow(model));
    }
    card.append(section);
  }
  return card;
}

function exampleCard() {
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
  el.gatewayBody.append(intro, keyCard(), mcpCard(), modelsCard(), exampleCard());

  el.gatewayBody.scrollTop = scroll;
  const enabledCount = view.models.filter((model) => model.enabled !== false).length;
  const active = view.activeNode?.name ?? "本机节点";
  el.gatewayStatus.textContent = `${enabledCount} / ${view.models.length} 条路由启用 · 默认节点 ${active} · 网关始终启用`;
}

export async function loadGateway() {
  el.gatewayStatus.textContent = "正在读取网关配置…";
  try {
    view = await getJson("/api/gateway");
    render();
  } catch (error) {
    el.gatewayStatus.textContent = `读取网关配置失败：${error.message}`;
    el.gatewayBody.replaceChildren(create("p", "hint", "网关配置读取失败。"));
  }
}

export function startGatewaySettings() {
  el.gatewayRefresh.addEventListener("click", () => void loadGateway());
  registerSettingsSection("gateway", () => void loadGateway());
  render();
}
