// 网关自动路由面板：按模型开关个人与全局路由，并展示请求统计。

import { postJson } from "../core/api.js";
import { formatCount, formatDateTime } from "../core/format.js";
import { isAdmin } from "../core/session.js";
import { create, makeButton } from "../core/ui.js";
import { capability, copyValue, formatDuration, setGatewayStatus, usageText } from "./util.js";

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

function modelRow(model, view, { render }) {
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
      `请求 ${model.stats.requests} · 成功率 ${rate}% · 平均 ${formatDuration(model.stats.avgMs)} · 最近 ${formatDateTime(model.stats.lastUsedAt)}${usage === "" ? "" : ` · 用量 ${usage}`}`,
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
        setGatewayStatus(`${next ? "已启用" : "已关闭"}个人路由：${model.id}`);
      } catch (error) {
        checkbox.checked = !next;
        checkbox.disabled = false;
        setGatewayStatus(`路由个人开关失败：${error.message}`);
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
          setGatewayStatus(`${next ? "已全局开放" : "已全局关闭"}路由：${model.id}`);
        } catch (error) {
          checkbox.checked = !next;
          checkbox.disabled = false;
          setGatewayStatus(`路由全局开关失败：${error.message}`);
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

export function buildModelsCard(view, handlers) {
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
      section.append(modelRow(model, view, handlers));
    }
    card.append(section);
  }
  return card;
}
