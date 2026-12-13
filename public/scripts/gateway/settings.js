// 网关设置：对外路由、密钥与目标回退顺序。

import { getJson, postJson } from "../core/api.js";
import { el } from "../core/dom.js";
import { create, makeButton } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";

const MODALITIES = ["text", "image", "video"];
const LABELS = { text: "文本", image: "图片", video: "视频" };
const BASE_URL = `${window.location.origin}/v1`;

let view = null;
let draft = null;
let dirty = false;
let saving = false;
let newToken = "";
let localPicker = null;

function clone(value) {
  return {
    enabled: value.enabled === true,
    routes: value.routes.map((route) => ({
      id: route.id,
      label: route.label,
      enabled: route.enabled !== false,
      input: [...route.input],
      output: [...route.output],
      targets: route.targets.map((target) => ({ kind: target.kind, id: target.id, label: target.label })),
    })),
  };
}

function markDirty() {
  dirty = true;
  el.gatewayStatus.textContent = "有未保存的修改";
  el.gatewaySave.disabled = false;
}

function field(label, value, onInput, options = {}) {
  const box = create("label", "field");
  box.append(create("span", "field-label", label));
  const input = create("input");
  input.type = options.type ?? "text";
  input.value = value;
  input.autocomplete = "off";
  if (options.placeholder !== undefined) {
    input.placeholder = options.placeholder;
  }
  input.addEventListener("input", () => {
    onInput(input.value);
    markDirty();
  });
  box.append(input);
  return box;
}

function selectField(label, value, options, onChange) {
  const box = create("label", "field");
  box.append(create("span", "field-label", label));
  const select = create("select");
  for (const [id, text] of options) {
    const option = create("option", "", text);
    option.value = id;
    select.append(option);
  }
  select.value = value;
  select.addEventListener("change", () => {
    onChange(select.value);
    markDirty();
  });
  box.append(select);
  return box;
}

function modalityPicker(route, key) {
  const row = create("div", "online-modalities");
  for (const modality of MODALITIES) {
    const option = create("label", "online-modality");
    const input = create("input");
    input.type = "checkbox";
    input.checked = route[key].includes(modality);
    input.addEventListener("change", () => {
      const selected = new Set(route[key]);
      if (input.checked) {
        selected.add(modality);
      } else {
        selected.delete(modality);
      }
      route[key] = MODALITIES.filter((item) => selected.has(item));
      markDirty();
    });
    option.append(input, document.createTextNode(LABELS[modality]));
    row.append(option);
  }
  return row;
}

function routeId(label, fallback) {
  const base = label
    .replace(/（.*$/s, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base === "" ? fallback : base;
}

function uniqueRouteId(wanted) {
  const ids = new Set(draft.routes.map((route) => route.id));
  if (!ids.has(wanted)) {
    return wanted;
  }
  let index = 2;
  while (ids.has(`${wanted}-${index}`)) {
    index += 1;
  }
  return `${wanted}-${index}`;
}

function targets(kind) {
  return view?.targets?.[kind] ?? [];
}

function targetLabel(target) {
  const found = targets(target.kind).find((item) => item.id === target.id);
  return found?.label ?? target.label ?? "模型已删除";
}

function targetOptions(route, target) {
  const options = targets(target.kind).map((item) => [item.id, item.label]);
  if (!options.some(([id]) => id === target.id)) {
    options.unshift([target.id, targetLabel(target)]);
  }
  return options;
}

function addTarget(route) {
  const online = targets("online");
  const local = targets("local");
  if (online.length > 0) {
    route.targets.push({ kind: "online", id: online[0].id, label: online[0].label });
  } else if (local.length > 0) {
    route.targets.push({ kind: "local", id: local[0].id, label: local[0].label });
  }
  markDirty();
  render();
}

function targetRow(route, target, index) {
  const row = create("div", "gateway-target");
  const kind = selectField("目标类型", target.kind, [
    ["online", "在线模型"],
    ["local", "本地模型"],
  ], (value) => {
    target.kind = value;
    const options = targets(value);
    target.id = options[0]?.id ?? "";
    target.label = options[0]?.label ?? "";
    render();
  });
  const targetSelect = selectField("目标", target.id, targetOptions(route, target), (value) => {
    target.id = value;
    target.label = targets(target.kind).find((item) => item.id === value)?.label ?? value;
  });
  const controls = create("span", "gateway-target-actions");
  const up = makeButton("↑", "ghost tiny", () => {
    if (index > 0) {
      [route.targets[index - 1], route.targets[index]] = [route.targets[index], route.targets[index - 1]];
      markDirty();
      render();
    }
  });
  up.disabled = index === 0;
  up.title = "提高优先级";
  const down = makeButton("↓", "ghost tiny", () => {
    if (index < route.targets.length - 1) {
      [route.targets[index + 1], route.targets[index]] = [route.targets[index], route.targets[index + 1]];
      markDirty();
      render();
    }
  });
  down.disabled = index === route.targets.length - 1;
  down.title = "降低优先级";
  const remove = makeButton("删除", "ghost tiny danger-text", () => {
    route.targets = route.targets.filter((item) => item !== target);
    markDirty();
    render();
  });
  controls.append(up, down, remove);
  row.append(kind, targetSelect, controls);
  return row;
}

function routeCard(route) {
  const card = create("section", "online-provider gateway-route");
  const head = create("div", "online-provider-head");
  const title = create("strong", "", route.label === "" ? "未命名路由" : route.label);
  head.append(title);
  const enabled = create("label", "online-modality");
  const enabledInput = create("input");
  enabledInput.type = "checkbox";
  enabledInput.checked = route.enabled !== false;
  enabledInput.addEventListener("change", () => {
    route.enabled = enabledInput.checked;
    markDirty();
  });
  enabled.append(enabledInput, document.createTextNode("启用"));
  head.append(enabled);
  const order = create("span", "gateway-route-order");
  const index = draft.routes.indexOf(route);
  const up = makeButton("↑", "ghost tiny", () => {
    if (index > 0) {
      [draft.routes[index - 1], draft.routes[index]] = [draft.routes[index], draft.routes[index - 1]];
      markDirty();
      render();
    }
  });
  up.disabled = index <= 0;
  up.title = "提高默认优先级";
  const down = makeButton("↓", "ghost tiny", () => {
    if (index < draft.routes.length - 1) {
      [draft.routes[index + 1], draft.routes[index]] = [draft.routes[index], draft.routes[index + 1]];
      markDirty();
      render();
    }
  });
  down.disabled = index >= draft.routes.length - 1;
  down.title = "降低默认优先级";
  order.append(up, down);
  head.append(order);
  head.append(makeButton("删除路由", "ghost tiny danger-text", () => {
    draft.routes = draft.routes.filter((item) => item !== route);
    markDirty();
    render();
  }));

  const fields = create("div", "online-fields");
  fields.append(
    field("路由标识", route.id, (value) => { route.id = value.trim(); }, { placeholder: "例如 gpt-4o-mini" }),
    field("显示名称", route.label, (value) => {
      route.label = value;
      title.textContent = value === "" ? "未命名路由" : value;
    }, { placeholder: "例如 快速文本" }),
  );
  card.append(head, fields);

  const capabilities = create("div", "online-capabilities");
  const input = create("div", "online-capability");
  input.append(create("span", "field-label", "输入支持"), modalityPicker(route, "input"));
  const output = create("div", "online-capability");
  output.append(create("span", "field-label", "输出支持"), modalityPicker(route, "output"));
  capabilities.append(input, output);
  card.append(capabilities);

  const targetHead = create("div", "resource-heading");
  targetHead.append(create("h3", "", "目标顺序"));
  targetHead.append(create("span", "hint", "按顺序尝试，前一个失败后使用下一个"));
  targetHead.append(makeButton("添加目标", "ghost tiny", () => addTarget(route)));
  card.append(targetHead);
  if (route.targets.length === 0) {
    card.append(create("p", "hint", "至少添加一个目标才能保存。"));
  } else {
    route.targets.forEach((target, index) => card.append(targetRow(route, target, index)));
  }
  return card;
}

function addRoute(seed = null) {
  const online = targets("online");
  const local = targets("local");
  const target = seed ?? (online[0] ?? local[0] ?? null);
  if (target === null) {
    el.gatewayStatus.textContent = "先在在线模型或本地模型中添加可用目标";
    return;
  }
  const id = uniqueRouteId(routeId(seed?.label ?? "route", `route-${Date.now().toString(36)}`));
  draft.routes.push({
    id,
    label: seed?.label ?? "新路由",
    enabled: true,
    input: seed?.input ?? ["text"],
    output: seed?.output ?? ["text"],
    targets: [{ kind: target.kind, id: target.id, label: target.label }],
  });
  markDirty();
  render();
}

function addOnlineRoutes() {
  const covered = new Set(draft.routes.flatMap((route) => route.targets.map((target) => `${target.kind}:${target.id}`)));
  let added = 0;
  for (const target of targets("online")) {
    if (covered.has(`online:${target.id}`)) {
      continue;
    }
    const id = uniqueRouteId(routeId(target.label, target.id));
    if (draft.routes.some((route) => route.id === id)) {
      continue;
    }
    draft.routes.push({
      id,
      label: target.label,
      enabled: true,
      input: target.input,
      output: target.output,
      targets: [{ kind: "online", id: target.id, label: target.label }],
    });
    added += 1;
  }
  if (added === 0) {
    el.gatewayStatus.textContent = "没有可新增的在线路由";
    return;
  }
  markDirty();
  render();
}

function addLocalRoute(targetId) {
  const target = targets("local").find((item) => item.id === targetId);
  if (target === undefined) {
    el.gatewayStatus.textContent = "请选择本地模型";
    return;
  }
  if (draft.routes.some((route) => route.targets.some((item) => item.kind === "local" && item.id === target.id))) {
    el.gatewayStatus.textContent = "该本地模型已经有路由";
    return;
  }
  const id = uniqueRouteId(routeId(target.label, target.id));
  draft.routes.push({
    id,
    label: target.label,
    enabled: true,
    input: target.input,
    output: target.output,
    targets: [{ kind: "local", id: target.id, label: target.label }],
  });
  localPicker = null;
  markDirty();
  render();
}

function localPickerCard() {
  const card = create("section", "gateway-local-picker");
  card.append(create("strong", "", "选择本地模型"));
  card.append(create("span", "hint", "一次添加一个本地模型；更多目标可以在路由里继续添加。"));
  const row = create("div", "gateway-local-row");
  const select = create("select");
  const placeholder = create("option", "", "选择本地模型");
  placeholder.value = "";
  select.append(placeholder);
  const options = [...targets("local")].sort((left, right) => left.label.localeCompare(right.label, "zh-CN"));
  for (const target of options) {
    const option = create("option", "", target.label);
    option.value = target.id;
    select.append(option);
  }
  select.value = localPicker ?? "";
  const add = makeButton("添加路由", "primary small", () => addLocalRoute(select.value));
  add.disabled = select.value === "";
  select.addEventListener("change", () => {
    localPicker = select.value;
    add.disabled = select.value === "";
  });
  const cancel = makeButton("取消", "ghost small", () => {
    localPicker = null;
    render();
  });
  row.append(select, add, cancel);
  card.append(row);
  return card;
}

function keyCard() {
  const card = create("section", "online-provider gateway-keys");
  const head = create("div", "online-provider-head");
  head.append(create("strong", "", "网关密钥"));
  head.append(create("span", "hint", "Bearer 令牌只显示一次"));
  card.append(head);

  const form = create("div", "gateway-key-add");
  const input = create("input");
  input.placeholder = "密钥名称，例如 Open WebUI";
  const add = makeButton("新增密钥", "primary small", async () => {
    add.disabled = true;
    try {
      const result = await postJson("/api/gateway/key", { name: input.value.trim() });
      view.keys = result.keys;
      newToken = result.token;
      input.value = "";
      render();
    } catch (error) {
      el.gatewayStatus.textContent = `新增密钥失败：${error.message}`;
    } finally {
      add.disabled = false;
    }
  });
  form.append(input, add);
  card.append(form);

  if (newToken !== "") {
    const tokenBox = create("div", "gateway-token");
    tokenBox.append(create("span", "field-label", "新密钥"));
    const output = create("input");
    output.readOnly = true;
    output.value = newToken;
    const copy = makeButton("复制", "ghost tiny", async () => {
      await navigator.clipboard.writeText(newToken);
      el.gatewayStatus.textContent = "密钥已复制";
    });
    tokenBox.append(output, copy);
    tokenBox.append(create("span", "hint", "关闭设置后不会再显示完整密钥。"));
    card.append(tokenBox);
  }

  if (view.keys.length === 0) {
    card.append(create("p", "hint", "尚未创建网关密钥。"));
  } else {
    const list = create("div", "gateway-key-list");
    for (const key of view.keys) {
      const row = create("div", "gateway-key");
      const copy = create("div", "gateway-key-copy");
      copy.append(
        create("strong", "", key.name),
        create("code", "", `${key.prefix}…`),
        create("span", "hint", key.lastUsedAt === null ? "尚未使用" : `最近使用 ${new Date(key.lastUsedAt).toLocaleString()}`),
      );
      const remove = makeButton("撤销", "ghost tiny danger-text", async () => {
        if (!window.confirm(`撤销密钥「${key.name}」？`)) {
          return;
        }
        try {
          const result = await postJson("/api/gateway/key/delete", { id: key.id });
          view.keys = result.keys;
          render();
        } catch (error) {
          el.gatewayStatus.textContent = `撤销失败：${error.message}`;
        }
      });
      row.append(copy, remove);
      list.append(row);
    }
    card.append(list);
  }
  return card;
}

function render() {
  if (draft === null) {
    el.gatewayBody.replaceChildren(create("p", "hint", "正在读取网关配置…"));
    return;
  }
  const scroll = el.gatewayBody.scrollTop;
  el.gatewayBody.replaceChildren();

  const intro = create("section", "gateway-intro");
  const enable = create("label", "field checkbox-field");
  enable.append(create("span", "field-label", "启用网关"));
  const switchBox = create("span", "switch");
  const enabled = create("input");
  enabled.type = "checkbox";
  enabled.checked = draft.enabled;
  enabled.addEventListener("change", () => {
    draft.enabled = enabled.checked;
    markDirty();
  });
  const track = create("span", "switch-track");
  track.append(create("span", "switch-thumb"));
  switchBox.append(enabled, track);
  enable.append(switchBox);
  intro.append(enable);
  const base = create("p", "gateway-base");
  base.append(create("span", "field-label", "接口地址"), create("code", "", BASE_URL));
  intro.append(base);
  intro.append(create("p", "hint", "对外接口使用 OpenAI 兼容结构；请求头需要 Authorization: Bearer <网关密钥>。"));
  el.gatewayBody.append(intro, keyCard());

  const toolbar = create("div", "online-toolbar gateway-toolbar");
  const copy = create("div");
  copy.append(create("strong", "", `${draft.routes.length} 条路由`));
  copy.append(create("p", "hint", "路由标识就是请求中的 model；未指定 model 时使用第一条匹配输出的路由，目标按顺序回退。"));
  const actions = create("div", "gateway-toolbar-actions");
  actions.append(
    makeButton("新增路由", "primary small", () => addRoute()),
    makeButton("从在线模型生成", "ghost small", () => addOnlineRoutes()),
    makeButton("添加本地路由", "ghost small", () => {
      localPicker = targets("local")[0]?.id ?? "";
      render();
    }),
  );
  toolbar.append(copy, actions);
  el.gatewayBody.append(toolbar);
  if (localPicker !== null) {
    el.gatewayBody.append(localPickerCard());
  }

  if (draft.routes.length === 0) {
    const empty = create("div", "resource-summary");
    empty.append(create("strong", "", "尚未配置网关路由"));
    empty.append(create("span", "hint", "新增路由或添加本地路由，然后保存并启用网关。"));
    el.gatewayBody.append(empty);
  } else {
    for (const route of draft.routes) {
      el.gatewayBody.append(routeCard(route));
    }
  }
  el.gatewayBody.scrollTop = scroll;
  el.gatewaySave.disabled = !dirty || saving;
  el.gatewayStatus.textContent = dirty ? "有未保存的修改" : `${draft.routes.length} 条路由 · ${draft.enabled ? "已启用" : "未启用"}`;
}

export async function loadGateway(force = false) {
  if (dirty && !force) {
    render();
    return;
  }
  if (dirty && force && !window.confirm("重新读取会丢弃未保存的修改，继续？")) {
    return;
  }
  el.gatewayStatus.textContent = "正在读取网关配置…";
  try {
    view = await getJson("/api/gateway");
    draft = clone(view);
    newToken = "";
    localPicker = null;
    dirty = false;
    render();
  } catch (error) {
    el.gatewayStatus.textContent = `读取网关配置失败：${error.message}`;
    el.gatewayBody.replaceChildren(create("p", "hint", "网关配置读取失败。"));
  }
}

async function save() {
  if (saving || draft === null) {
    return;
  }
  saving = true;
  el.gatewaySave.disabled = true;
  el.gatewayStatus.textContent = "正在保存网关…";
  try {
    view = await postJson("/api/gateway/save", {
      enabled: draft.enabled,
      routes: draft.routes,
    });
    draft = clone(view);
    newToken = "";
    localPicker = null;
    dirty = false;
    render();
    el.gatewayStatus.textContent = `已保存 ${view.routes.length} 条路由 · ${view.enabled ? "已启用" : "未启用"}`;
  } catch (error) {
    el.gatewayStatus.textContent = `保存失败：${error.message}`;
    el.gatewaySave.disabled = false;
  } finally {
    saving = false;
  }
}

export function startGatewaySettings() {
  el.gatewaySave.addEventListener("click", () => void save());
  el.gatewayCancel.addEventListener("click", () => void loadGateway(true));
  el.gatewayRefresh.addEventListener("click", () => void loadGateway(true));
  registerSettingsSection("gateway", () => void loadGateway());
  render();
}
