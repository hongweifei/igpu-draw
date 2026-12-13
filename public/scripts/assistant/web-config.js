// 联网搜索服务设置：供应商、接口地址、密钥与启用顺序。

import { getJson, postJson } from "../core/api.js";
import { el, setStatus } from "../core/dom.js";
import { create } from "../core/ui.js";

let providers = null;
let busy = false;

function field(label, value, type, placeholder, onInput) {
  const box = create("label", "field");
  box.append(create("span", "field-label", label));
  const input = create("input");
  input.type = type;
  input.value = value;
  input.autocomplete = "off";
  input.placeholder = placeholder;
  input.addEventListener("input", () => {
    onInput(input.value);
  });
  box.append(input);
  return box;
}

function providerCard(provider, index) {
  const card = create("section", "web-service");
  const head = create("div", "web-service-head");
  const enabled = create("label", "web-service-toggle");
  const checkbox = create("input");
  checkbox.type = "checkbox";
  checkbox.checked = provider.enabled === true;
  checkbox.addEventListener("change", () => {
    provider.enabled = checkbox.checked;
  });
  enabled.append(checkbox, document.createTextNode("启用"));
  head.append(create("strong", "", `${index + 1}. ${provider.label}`), enabled);
  card.append(head, create("p", "hint", provider.note));

  const fields = create("div", "web-service-fields");
  const keyHint = provider.envKeySet
    ? `环境变量 ${provider.envKey} 已配置，可留空`
    : provider.keyless
      ? "可留空，使用免密钥额度"
      : provider.id === "searxng" ? "可选访问 Token" : "必填";
  fields.append(
    field(provider.id === "searxng" ? "访问 Token" : "API Key", provider.apiKey, "password", keyHint, (value) => {
      provider.apiKey = value;
    }),
    field("接口地址", provider.baseUrl, "url", provider.baseUrl || "https://", (value) => {
      provider.baseUrl = value;
    }),
  );
  card.append(fields);
  return card;
}

function render() {
  el.webSearchBody.replaceChildren();
  if (providers === null) {
    el.webSearchBody.append(create("p", "hint", "正在读取联网服务…"));
    return;
  }
  for (const [index, provider] of providers.entries()) {
    el.webSearchBody.append(providerCard(provider, index));
  }
  el.webSearchStatus.textContent = "免密钥服务可直接使用；Tavily 与 Exa 需要 API Key。";
}

function close() {
  if (busy) {
    return;
  }
  el.webSearchOverlay.hidden = true;
}

async function load() {
  el.webSearchStatus.textContent = "正在读取联网服务…";
  try {
    const view = await getJson("/api/assistant/web-config");
    providers = view.providers.map((provider) => ({ ...provider }));
    render();
  } catch (error) {
    providers = null;
    el.webSearchBody.replaceChildren(create("p", "hint", `读取失败：${error.message}`));
    el.webSearchStatus.textContent = "读取联网服务失败";
  }
}

async function save() {
  if (busy || providers === null) {
    return;
  }
  busy = true;
  el.webSearchSave.disabled = true;
  el.webSearchStatus.textContent = "正在保存联网服务…";
  try {
    const body = {
      providers: Object.fromEntries(providers.map((provider) => [
        provider.id,
        {
          enabled: provider.enabled === true,
          apiKey: provider.apiKey,
          baseUrl: provider.baseUrl,
        },
      ])),
    };
    const view = await postJson("/api/assistant/web-config", body);
    providers = view.providers.map((provider) => ({ ...provider }));
    render();
    el.webSearchStatus.textContent = "联网服务已保存。";
    setStatus("联网服务已保存", `${providers.filter((provider) => provider.enabled).length} 个服务已启用`);
  } catch (error) {
    el.webSearchStatus.textContent = `保存失败：${error.message}`;
    setStatus("联网服务保存失败", error.message);
  } finally {
    busy = false;
    el.webSearchSave.disabled = false;
  }
}

export function startWebConfig() {
  el.assistantWebSettings.addEventListener("click", () => {
    el.webSearchOverlay.hidden = false;
    void load();
  });
  el.webSearchClose.addEventListener("click", close);
  el.webSearchCancel.addEventListener("click", close);
  el.webSearchSave.addEventListener("click", () => {
    void save();
  });
  el.webSearchOverlay.addEventListener("click", (event) => {
    if (event.target === el.webSearchOverlay) {
      close();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.webSearchOverlay.hidden) {
      close();
    }
  });
}
