// 模型卡片的唯一渲染入口。
//
// 本地运行方式与 Ryzen AI 官方权重把各自的数据整理成同一份视图，再交给
// 这里生成标题、状态、规格、依赖与操作区，避免不同通道各写一套卡片。

import { create, makeButton } from "../core/ui.js";
import { badge } from "./shared.js";

function actionButton(action) {
  const className = action.className ?? (action.primary === true ? "primary tiny" : "ghost tiny");
  const button = makeButton(action.label, className, (event) => {
    action.onClick?.(event);
  });
  button.disabled = action.disabled === true;
  if (typeof action.title === "string" && action.title !== "") {
    button.title = action.title;
  }
  return button;
}

function buildBadges(items) {
  const row = create("div", "model-card-badges");
  for (const item of items) {
    row.append(badge(item.text, item.kind ?? "", item.title ?? ""));
  }
  return row;
}

function buildFacts(values) {
  const row = create("div", "model-card-facts");
  for (const value of values) {
    row.append(create("span", "", value));
  }
  return row;
}

function buildSource(view) {
  const row = create("div", "model-card-source");
  if (typeof view.meta === "string" && view.meta !== "") {
    row.append(create("span", "", view.meta));
  }
  if (typeof view.path === "string" && view.path !== "") {
    const path = create("code", "model-card-path", view.path);
    path.title = view.path;
    row.append(path);
  }
  return row.children.length === 0 ? null : row;
}

export function renderModelCard(card, view) {
  card.innerHTML = "";
  card.className = `model-card${view.flat === true ? " flat" : ""}${view.className ? ` ${view.className}` : ""}`;

  const head = create("header", "model-card-head");
  const title = create("div", "model-card-title");
  title.append(create("strong", "", view.title));
  if (typeof view.variant === "string" && view.variant !== "") {
    title.append(create("span", "model-card-variant", view.variant));
  }
  head.append(title);
  if (view.status !== null && view.status !== undefined) {
    head.append(badge(view.status.text, view.status.kind ?? ""));
  }
  card.append(head);

  if (view.badges.length > 0) {
    card.append(buildBadges(view.badges));
  }
  if (typeof view.note === "string" && view.note !== "") {
    card.append(create("p", "model-card-note", view.note));
  }

  const body = create("div", "model-card-body");
  if (view.facts.length > 0) {
    body.append(buildFacts(view.facts));
  }
  const source = buildSource(view);
  if (source !== null) {
    body.append(source);
  }
  if (view.progress !== null && view.progress !== undefined && view.progress !== "") {
    body.append(create("span", "model-card-progress", view.progress));
  }
  if (view.error !== null && view.error !== undefined && view.error !== "") {
    body.append(create("span", "model-card-error", view.error));
  }
  if (view.details.length > 0) {
    const details = create("div", "model-card-details");
    for (const detail of view.details) {
      details.append(detail);
    }
    body.append(details);
  }
  if (body.children.length > 0) {
    card.append(body);
  }

  if (view.actions.length > 0) {
    const actions = create("footer", "model-card-actions");
    for (const action of view.actions) {
      actions.append(actionButton(action));
    }
    card.append(actions);
  }
}

export function buildModelCard(view) {
  const card = create("article", "model-card");
  renderModelCard(card, view);
  return card;
}
