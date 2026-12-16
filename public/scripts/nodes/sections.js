// 节点管理页的动态内容：节点卡片、成员授权、连接配置、本机服务令牌与节点列表。

import { formatBytes, formatDateTime } from "../core/format.js";
import { create, makeButton } from "../core/ui.js";
import { memberUsers, sections, setStatus, state } from "./state.js";
import { hardwareModel, nodeTransport } from "./transport.js";

function transportBadge(transport) {
  if (transport === "local") {
    return create("span", "nodes-badge local", "本机");
  }
  if (transport === "link") {
    return create("span", "nodes-badge transport link", "反向连接");
  }
  return create("span", "nodes-badge transport direct", "直连");
}

function statusBadge(node) {
  if (node.enabled === false) {
    return create("span", "nodes-badge disabled", "已停用");
  }
  if (node.status?.online === true) {
    return create("span", "nodes-badge online", "在线");
  }
  if (node.status?.fetchedAt === null || node.status?.fetchedAt === undefined) {
    if (!node.status?.error) {
      return create("span", "nodes-badge unknown", "尚未检测");
    }
  }
  return create("span", "nodes-badge offline", "离线");
}

function nodeInfoLine(node) {
  const info = node.node;
  if (info === null || info === undefined) {
    return "";
  }
  const parts = [
    info.hostname,
    info.platformLabel ?? info.platform,
    info.version === null || info.version === undefined || info.version === "" ? "" : `v${info.version}`,
  ].filter((value) => typeof value === "string" && value !== "");
  return parts.join(" · ");
}

function hardwareLine(node) {
  const hardware = node.hardware;
  if (hardware === null || hardware === undefined) {
    return "";
  }
  const model = hardwareModel(hardware);
  const memory = typeof hardware.memoryBytes === "number" && hardware.memoryBytes > 0
    ? `${formatBytes(hardware.memoryBytes)} 内存`
    : "";
  return [model, memory].filter((value) => value !== "").join(" · ");
}

function buildGrantSection(node, actions) {
  const details = create("details", "nodes-grants");
  const granted = new Set(Array.isArray(node.grants) ? node.grants : []);
  const members = memberUsers();
  const summary = create("summary", "", "");
  summary.append(
    create("span", "", "成员授权"),
    create("span", "counter", `${granted.size} 个成员`),
  );
  details.append(summary);
  details.append(create(
    "p",
    "hint",
    "管理员始终可以使用全部节点。成员需要在这里明确授权，授权只决定节点访问，不改变内容库归属。",
  ));
  if (members.length === 0) {
    details.append(create("p", "nodes-empty", "当前没有可授权的成员账号。"));
    return details;
  }
  const list = create("div", "nodes-grant-list");
  for (const member of members) {
    const row = create("label", "nodes-grant");
    const checkbox = create("input");
    checkbox.type = "checkbox";
    checkbox.value = member.id;
    checkbox.checked = granted.has(member.id);
    row.append(checkbox, create("span", "", member.name));
    list.append(row);
  }
  const save = makeButton("保存授权", "ghost tiny", () => {
    void actions.saveNodeGrants(node, list.querySelectorAll("input[type=checkbox]"));
  });
  details.append(list, save);
  return details;
}

function buildNodeCard(node, actions) {
  const transport = nodeTransport(node);
  const local = transport === "local";
  const link = transport === "link";
  const current = node.id === state.activeNodeId;
  const online = local || node.status?.online === true;
  const enabled = node.enabled !== false;
  const card = create("article", "nodes-card");
  if (local) {
    card.classList.add("local");
  }
  if (current) {
    card.classList.add("current");
  }
  if (node.enabled === false) {
    card.classList.add("disabled");
  }

  const head = create("div", "nodes-card-head");
  const title = create("div", "nodes-card-title");
  title.append(create("strong", "", node.name ?? "未命名节点"));
  const badges = create("div", "nodes-card-badges");
  badges.append(transportBadge(transport));
  badges.append(statusBadge(node));
  if (current) {
    badges.append(create("span", "nodes-badge current", "当前节点"));
  }
  if (node.enabled === false) {
    badges.append(create("span", "nodes-badge muted", "未启用"));
  }
  title.append(badges);
  head.append(title);

  const cardActions = create("div", "nodes-card-actions");
  const use = makeButton(current ? "当前节点" : "使用此节点", current ? "ghost tiny" : "primary tiny", () => {
    void actions.switchToNode(node);
  });
  use.disabled = state.busy || current || !enabled || (!online && !local);
  if (current) {
    use.title = "当前计算节点";
  } else if (!enabled) {
    use.title = "节点已停用";
  } else if (!online && !local) {
    use.title = "节点离线，暂时无法切换";
  } else {
    use.title = `切换到节点「${node.name ?? "未命名节点"}」`;
  }
  cardActions.append(use);
  if (!local) {
    const edit = makeButton("编辑", "ghost tiny", () => {
      actions.startEdit(node);
    });
    const refresh = makeButton("刷新", "ghost tiny", () => {
      void actions.refreshOne(node);
    });
    edit.disabled = state.busy;
    refresh.disabled = state.busy;
    cardActions.append(edit, refresh);
    if (link) {
      const config = makeButton("连接配置", "ghost tiny", () => {
        actions.showLinkConfig(node);
      });
      config.disabled = state.busy;
      const rotate = makeButton("重新生成连接令牌", "ghost tiny", () => {
        void actions.rotateLinkToken(node);
      });
      rotate.disabled = state.busy;
      cardActions.append(config, rotate);
    } else {
      const token = typeof node.token === "string" ? node.token : "";
      const copyToken = makeButton("复制令牌", "ghost tiny", () => {
        if (token === "") {
          setStatus("该节点尚未保存节点服务令牌");
          return;
        }
        actions.copy(token, "节点服务令牌");
      });
      copyToken.title = token === "" ? "尚未保存节点服务令牌" : "复制已保存的节点服务令牌";
      cardActions.append(copyToken);
    }
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      void actions.removeNode(node);
    });
    remove.disabled = state.busy;
    cardActions.append(remove);
  }
  head.append(cardActions);
  card.append(head);

  const url = create("div", "nodes-card-url");
  if (link) {
    url.append(create("span", "field-label", "连接方式"), create("span", "nodes-connection", "由节点主动连接协调端"));
  } else if (local) {
    url.append(create("span", "field-label", "连接方式"), create("span", "nodes-connection", "本机"));
  } else {
    url.append(create("span", "field-label", "服务地址"), create("code", "", node.baseUrl ?? ""));
  }
  card.append(url);

  const details = create("div", "nodes-card-details");
  const info = nodeInfoLine(node);
  if (info !== "") {
    details.append(create("p", "nodes-info", `节点：${info}`));
  }
  const hardware = hardwareLine(node);
  if (hardware !== "") {
    details.append(create("p", "nodes-info", `硬件：${hardware}`));
  }
  const presetCount = Array.isArray(node.presets) ? node.presets.length : 0;
  details.append(create("p", "nodes-info", `可运行模型：${presetCount} 个`));

  const fetchedAt = formatDateTime(node.status?.fetchedAt);
  if (fetchedAt !== "") {
    details.append(create("p", "nodes-meta", `${link ? "最近连接" : "最近检测"}：${fetchedAt}`));
  }
  if (node.enabled !== false && node.status?.online !== true && node.status?.error) {
    details.append(create("p", "nodes-error", `最近错误：${node.status.error}`));
  } else if (node.enabled !== false) {
    const lastErrorAt = formatDateTime(node.status?.lastErrorAt);
    if (node.status?.online !== true && lastErrorAt !== "") {
      details.append(create("p", "nodes-meta", `上次失败：${lastErrorAt}`));
    }
  }
  card.append(details);

  if (Array.isArray(node.presets) && node.presets.length > 0) {
    const presets = create("div", "nodes-presets");
    for (const preset of node.presets) {
      const chip = create("span", "nodes-preset");
      const label = preset.label ?? preset.id ?? "未命名模型";
      const labels = [label, preset.channelLabel ?? "", (preset.forwardDepth ?? 0) > 0 ? "转发" : ""]
        .filter((value) => value !== "");
      chip.textContent = labels.join(" · ");
      chip.title = label;
      presets.append(chip);
    }
    card.append(presets);
  }
  if (!local) {
    card.append(buildGrantSection(node, actions));
  }
  return card;
}

function linkConfigText(token, address = window.location.origin) {
  return `协调端地址：${address}\n连接令牌：${token}`;
}

export function renderLinkToken(actions) {
  const container = sections.linkToken;
  if (container === null) {
    return;
  }
  container.replaceChildren();
  const pending = state.pendingLink;
  if (pending === null) {
    container.hidden = true;
    return;
  }
  container.hidden = false;

  const head = create("div", "nodes-link-head");
  const title = create("div", "nodes-link-title");
  title.append(create("strong", "", "反向连接配置"));
  title.append(create("span", "nodes-badge", "可随时复制"));
  head.append(title);
  container.append(head);

  container.append(create(
    "p",
    "hint",
    `节点「${pending.name}」的反向连接配置。在远程设备打开 iGPU Draw，进入「设置 → 运行设置 → 本机反向连接」，填写下面的协调端地址与连接令牌并保存。`,
  ));
  container.append(create(
    "p",
    "hint",
    "远程设备必须能访问这个地址；如果当前页面通过 localhost 打开，请把协调端地址改成远程设备可访问的主机名或 IP。",
  ));
  container.append(create(
    "p",
    "nodes-link-warning",
    "连接令牌可随时在节点卡片「连接配置」查看；「重新生成连接令牌」会生成新令牌，旧令牌会立即失效。",
  ));

  const addressInput = create("input");
  addressInput.type = "url";
  addressInput.value = pending.address;
  addressInput.placeholder = "http://<协调端地址>:8765";
  addressInput.addEventListener("input", () => {
    pending.address = addressInput.value.trim() || window.location.origin;
  });

  const rows = create("div", "nodes-link-env");
  const addressRow = create("div", "nodes-link-row");
  addressRow.append(
    create("span", "field-label", "协调端地址"),
    addressInput,
    makeButton("复制地址", "ghost tiny", () => {
      const address = addressInput.value.trim() || window.location.origin;
      pending.address = address;
      actions.copy(address, "协调端地址");
    }),
  );
  const tokenRow = create("div", "nodes-link-row");
  tokenRow.append(
    create("span", "field-label", "连接令牌"),
    create("code", "nodes-link-token", pending.token),
    makeButton("复制令牌", "ghost tiny", () => actions.copy(pending.token, "连接令牌")),
  );
  rows.append(addressRow, tokenRow);
  container.append(rows);

  const actionsRow = create("div", "nodes-link-actions");
  actionsRow.append(
    makeButton("复制地址与令牌", "primary small", () => {
      const address = addressInput.value.trim() || window.location.origin;
      pending.address = address;
      actions.copy(linkConfigText(pending.token, address), "连接配置");
    }),
    makeButton("收起配置", "ghost small", () => {
      state.pendingLink = null;
      renderLinkToken(actions);
      setStatus("已收起连接配置");
    }),
  );
  container.append(actionsRow);
}

export function renderServiceToken(actions) {
  const container = sections.serviceToken;
  if (container === null) {
    return;
  }
  container.replaceChildren();
  const head = create("div", "nodes-link-head");
  const title = create("div", "nodes-link-title");
  title.append(create("strong", "", "本机节点服务令牌"));
  title.append(create("span", "nodes-badge", "仅管理员可见"));
  head.append(title);
  container.append(head);
  container.append(create(
    "p",
    "hint",
    "其他协调端把本机添加为直连节点时，需要复制这里的节点服务令牌。它不是网关令牌，不能用于 /v1 接口。",
  ));
  if (state.serviceOwner !== null) {
    container.append(create("p", "hint", `节点固定执行账号：${state.serviceOwner.name}。该账号提供节点级执行上下文；模型、工作流与目录按机器共享，协调端请求账号仍保存自己的生成结果。`));
  }
  if (state.serviceToken === "") {
    container.append(create("p", "nodes-empty", "正在读取节点服务令牌…"));
    return;
  }
  const row = create("div", "nodes-link-row");
  row.append(
    create("span", "field-label", "服务令牌"),
    create("code", "nodes-link-token", state.serviceToken),
    makeButton("复制令牌", "ghost tiny", () => actions.copy(state.serviceToken, "节点服务令牌")),
  );
  container.append(row);
  container.append(create(
    "p",
    "nodes-link-warning",
    "重新生成后，所有使用旧令牌的直连协调端都会断开，需要重新填写节点服务令牌。反向连接使用独立的连接令牌，不受影响。",
  ));
  container.append(makeButton("重新生成节点服务令牌", "ghost small", () => {
    void actions.rotateServiceToken();
  }));
}

export function renderList(actions) {
  const container = sections.list;
  if (container === null) {
    return;
  }
  container.replaceChildren();
  const head = create("div", "nodes-list-head");
  head.append(create("strong", "", "已配置节点"));
  head.append(create("span", "counter", String(state.nodes.length)));
  container.append(head);

  if (!state.loaded) {
    container.append(create("p", "nodes-empty", "正在读取计算节点…"));
    return;
  }
  if (state.loadError !== "") {
    container.append(create("p", "nodes-empty", `读取计算节点失败：${state.loadError}`));
    return;
  }
  if (state.nodes.length === 0) {
    container.append(create("p", "nodes-empty", "当前没有可用的计算节点。"));
    return;
  }
  const list = create("div", "nodes-list");
  for (const node of state.nodes) {
    list.append(buildNodeCard(node, actions));
  }
  container.append(list);
}
