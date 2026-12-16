// 网关令牌面板：新增、查看、复制、重新生成与撤销账号令牌。

import { postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { copyValue, setGatewayStatus } from "./util.js";

export function buildKeyCard(view, revealed, { render }) {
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
      setGatewayStatus("令牌已创建");
    } catch (error) {
      setGatewayStatus(`新增令牌失败：${error.message}`);
    } finally {
      add.disabled = false;
    }
  });
  form.append(input, add);
  card.append(form);

  if (view.keys.length === 0) {
    card.append(create("p", "hint", "尚未创建网关令牌。"));
    return card;
  }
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
        setGatewayStatus("令牌已重新生成");
      } catch (error) {
        rotate.disabled = false;
        setGatewayStatus(`重新生成失败：${error.message}`);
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
        setGatewayStatus("令牌已撤销");
      } catch (error) {
        setGatewayStatus(`撤销失败：${error.message}`);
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
  return card;
}
