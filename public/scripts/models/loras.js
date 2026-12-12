// LoRA 页签：本地清单、搜索、定位、删除与 VigenFlow 清单。

import { getJson, postJson } from "../core/api.js";
import { refreshLoras } from "../generation/catalog.js";
import { el, setStatus } from "../core/dom.js";
import { openEnginePanel } from "../engines/index.js";
import { revealTab } from "../core/layout.js";
import { locateLora } from "../loras/index.js";
import { openLoraDetail } from "../sites/lora-detail.js";
import { openLoraSite } from "../sites/lora-site.js";
import { state } from "../core/store.js";
import { create, makeButton } from "../core/ui.js";
import {
  badge,
  formatBytes,
  hideModelManager,
  sectionTitle,
  statusText,
  summary,
} from "./shared.js";
import { modelState } from "./state.js";

const VIGENFLOW_STATUS = {
  ok: "可用",
  ready: "可用",
  download: "需下载",
  downloading: "下载中",
  missing: "缺失",
  error: "不可用",
  failed: "不可用",
};

function vigenflowStatus(status) {
  return VIGENFLOW_STATUS[status] ?? (status === "" ? "未知" : status);
}

function loraMatches(item) {
  if (modelState.loraFilter === "") {
    return true;
  }
  const keyword = modelState.loraFilter.toLowerCase();
  return [item.label, item.path, item.trigger, item.baseModel, item.architecture]
    .filter((value) => typeof value === "string")
    .some((value) => value.toLowerCase().includes(keyword));
}

function locateLoraItem(item) {
  hideModelManager();
  revealTab("loras");
  setStatus("正在定位 LoRA", item.path);
  refreshLoras()
    .then(() => {
      if (!locateLora(item.path)) {
        setStatus("LoRA 不在当前通道清单中", item.path);
      }
    })
    .catch((error) => setStatus("LoRA 清单刷新失败", error.message));
}

function deleteLoraItem(item, button) {
  const confirmed = window.confirm(
    `删除 LoRA 文件？\n\n${item.path}\n\n文件、旁边的元数据以及 VigenFlow 清单中的对应注册都会被删除。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  statusText(`正在删除：${item.path}`);
  postJson("/api/loras/delete", { path: item.path })
    .then(() => {
      statusText(`已删除：${item.path}`);
      setStatus("LoRA 已删除", item.path);
      return loadLoras();
    })
    .then(() => {
      if (state.loraChannel !== "npu" || modelState.loraView?.vigenflow.running === true) {
        void refreshLoras().catch(() => {});
      }
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`删除失败：${error.message}`);
      setStatus("LoRA 删除失败", error.message);
    });
}

function buildLoraRow(item) {
  const row = create("div", "resource-lora");
  const copy = create("div", "resource-lora-copy");
  const head = create("div", "resource-lora-head");
  head.append(create("strong", "", item.label));
  if (item.source !== "") {
    head.append(badge(item.source === "civitai" ? "Civitai" : item.source, "used"));
  }
  copy.append(head);
  copy.append(create("code", "resource-path", item.path));

  const meta = [formatBytes(item.bytes), item.baseModel, item.architecture, item.title]
    .filter((value) => typeof value === "string" && value !== "")
    .join(" · ");
  if (meta !== "") {
    copy.append(create("span", "resource-meta", meta));
  }
  if (item.trigger !== "") {
    copy.append(create("span", "resource-trigger", `触发词 · ${item.trigger}`));
  }
  if (item.vigenflowModels.length > 0) {
    const tags = create("span", "resource-tags");
    for (const model of item.vigenflowModels) {
      tags.append(badge(model, "vigenflow"));
    }
    copy.append(tags);
  }
  if (item.pageUrl !== "") {
    const link = create("a", "resource-link", "来源");
    link.href = item.pageUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    copy.append(link);
  }
  row.append(copy);

  const actions = create("div", "resource-actions");
  actions.append(
    makeButton("详情", "ghost tiny", () => {
      openLoraDetail({
        title: item.label,
        subtitle: [item.baseModel, item.architecture].filter((value) => value !== "").join(" · "),
        facts: [
          ["路径", item.path],
          ["大小", formatBytes(item.bytes)],
          ["来源", item.source],
          ["触发词", item.trigger],
          ["VigenFlow", item.vigenflowModels.join("、")],
        ],
        triggers: item.trigger,
        description: item.title,
        link: item.pageUrl,
        source: "本地 LoRA",
      });
    }),
  );
  actions.append(makeButton("定位", "ghost tiny", () => locateLoraItem(item)));
  const remove = makeButton("删除", "ghost tiny danger-text", () => deleteLoraItem(item, remove));
  actions.append(remove);
  row.append(actions);
  return row;
}

function renderLoraItems() {
  const list = el.modelBody.querySelector(".resource-lora-list");
  if (list === null) {
    return;
  }
  list.innerHTML = "";
  const items = (modelState.loraView?.items ?? []).filter(loraMatches);
  if (items.length === 0) {
    list.append(
      create(
        "p",
        "resource-empty",
        (modelState.loraView?.items ?? []).length === 0 ? "LoRA 目录为空，打开站点下载。" : "没有匹配的 LoRA。",
      ),
    );
    return;
  }
  for (const item of items) {
    list.append(buildLoraRow(item));
  }
}

function buildVigenflowBlock() {
  const block = create("section", "resource-vigenflow");
  block.append(sectionTitle("VigenFlow 清单", modelState.loraView?.vigenflow.running ? "服务端当前可见条目" : ""));
  if (modelState.loraView === null || modelState.loraView.vigenflow.running !== true) {
    block.append(create("p", "hint", "VigenFlow 未运行。启动引擎后刷新，可查看当前模型清单。"));
    const open = makeButton("引擎面板", "ghost tiny", () => {
      hideModelManager();
      void openEnginePanel();
    });
    block.append(open);
    return block;
  }
  if (modelState.loraView.vigenflow.items.length === 0) {
    block.append(create("p", "hint", "当前 VigenFlow 清单中没有 LoRA。"));
    return block;
  }
  const groups = new Map();
  for (const item of modelState.loraView.vigenflow.items) {
    const list = groups.get(item.model) ?? [];
    list.push(item);
    groups.set(item.model, list);
  }
  for (const [model, items] of groups) {
    const group = create("div", "resource-vigenflow-group");
    group.append(create("strong", "", model));
    for (const item of items) {
      const row = create("div", "resource-file");
      const copy = create("div", "resource-file-copy");
      const label = item.name !== "" ? item.name : item.file.replace(/\.safetensors$/i, "");
      copy.append(create("strong", "", label === "" ? "未命名 LoRA" : label));
      copy.append(create("code", "resource-path", item.file === "" ? "没有文件路径" : item.file));
      const meta = [item.trigger === "" ? "" : `触发词 ${item.trigger}`, item.enabled ? "已启用" : ""]
        .filter((value) => value !== "")
        .join(" · ");
      if (meta !== "") {
        copy.append(create("span", "resource-meta", meta));
      }
      row.append(copy);
      row.append(badge(vigenflowStatus(item.status), item.status === "ok" ? "ready" : "missing"));
      if ((item.status === "download" || item.status === "missing") && item.file !== "") {
        const download = makeButton("下载", "ghost tiny", () => {
          download.disabled = true;
          download.textContent = "加入中…";
          postJson("/api/loras/vigenflow/download", { model: item.model, file: item.file })
            .then(() => {
              download.textContent = "已加入下载";
              statusText(`已加入下载管理器：${item.file}`);
              setStatus("LoRA 已加入下载管理器", item.file);
            })
            .catch((error) => {
              download.disabled = false;
              download.textContent = "下载";
              statusText(`下载加入失败：${error.message}`);
              setStatus("LoRA 下载加入失败", error.message);
            });
        });
        row.append(download);
      }
      group.append(row);
    }
    block.append(group);
  }
  return block;
}

export function renderLoras() {
  el.modelBody.innerHTML = "";
  if (modelState.loraView === null) {
    el.modelBody.append(create("p", "resource-empty", "尚未读取 LoRA 清单。"));
    return;
  }
  const summaryBox = summary(
    `${modelState.loraView.count} 个 LoRA · ${formatBytes(modelState.loraView.totalBytes)}`,
    modelState.loraView.directory,
  );
  el.modelBody.append(summaryBox);

  const toolbar = create("div", "resource-toolbar");
  const search = create("input", "search");
  search.type = "search";
  search.placeholder = "搜索名称、路径、触发词或基础模型";
  search.value = modelState.loraFilter;
  search.addEventListener("input", () => {
    modelState.loraFilter = search.value;
    renderLoraItems();
  });
  toolbar.append(search);
  toolbar.append(
    makeButton("打开 LoRA 站点", "ghost small", () => {
      hideModelManager();
      openLoraSite();
    }),
  );
  el.modelBody.append(toolbar);

  el.modelBody.append(sectionTitle("本地 LoRA"));
  const list = create("div", "resource-lora-list");
  el.modelBody.append(list);
  renderLoraItems();
  el.modelBody.append(buildVigenflowBlock());
}


export async function loadLoras() {
  const ticket = ++modelState.loraRequest;
  statusText("正在读取 LoRA 清单…");
  try {
    const payload = await getJson("/api/loras/manage");
    if (ticket !== modelState.loraRequest) {
      return;
    }
    modelState.loraView = payload;
    if (modelState.activeTab === "loras") {
      renderLoras();
      statusText("LoRA 清单已更新");
    }
  } catch (error) {
    statusText(`LoRA 清单读取失败：${error.message}`);
    setStatus("LoRA 清单读取失败", error.message);
  }
}
