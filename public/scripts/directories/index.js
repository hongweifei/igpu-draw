// 目录设置：模型与 LoRA 目录的机器级配置、排序与即时生效。
//
// 第一项始终是主目录；模型目录新增时同步加入对应的 loras 目录。保存后
// 服务端会刷新资源索引，界面同时通知模型与 LoRA 面板重新读取。

import { getJson, postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";

const body = document.getElementById("directoriesBody");
const status = document.getElementById("directoriesStatus");
const saveButton = document.getElementById("directoriesSave");
const resetButton = document.getElementById("directoriesReset");

let view = null;
let models = [];
let loras = [];
let busy = false;

function childLoras(directory) {
  const separator = directory.includes("\\") ? "\\" : "/";
  return `${directory.replace(/[\\/]+$/, "")}${separator}loras`;
}

function setStatus(text) {
  status.textContent = text;
}

function move(list, index, offset) {
  const target = index + offset;
  if (target < 0 || target >= list.length) {
    return;
  }
  [list[index], list[target]] = [list[target], list[index]];
}

function directoryEditor({ title, hint, key }) {
  const section = create("section", "directory-section");
  const head = create("div", "directory-section-head");
  const copy = create("div", "directory-section-copy");
  copy.append(create("strong", "", title));
  copy.append(create("p", "hint", hint));
  head.append(copy, create("span", "resource-badge used", key === "models" ? "模型" : "LoRA"));
  section.append(head);

  const list = key === "models" ? models : loras;
  if (list.length === 0) {
    section.append(create("p", "resource-empty", `尚未配置${title}目录。`));
  } else {
    const rows = create("div", "directory-list");
    for (const [index, directory] of list.entries()) {
      const row = create("div", "directory-row");
      const text = create("div", "directory-copy");
      text.append(create("code", "directory-path", directory));
      if (index === 0) {
        text.append(create("span", "resource-badge ready", "主目录"));
      } else {
        text.append(create("span", "resource-meta", `第 ${index + 1} 项`));
      }
      row.append(text);

      const actions = create("div", "directory-actions");
      const up = makeButton("上移", "ghost tiny", () => {
        move(list, index, -1);
        render();
      });
      up.disabled = index === 0;
      const down = makeButton("下移", "ghost tiny", () => {
        move(list, index, 1);
        render();
      });
      down.disabled = index === list.length - 1;
      const remove = makeButton("移除", "ghost tiny danger-text", () => {
        if (list.length <= 1) {
          setStatus(`${title}至少保留一项`);
          return;
        }
        list.splice(index, 1);
        render();
      });
      actions.append(up, down, remove);
      row.append(actions);
      rows.append(row);
    }
    section.append(rows);
  }

  const add = create("div", "directory-add");
  const input = create("input");
  input.type = "text";
  input.placeholder = key === "models" ? "模型目录，例如 ~/models 或 D:\\models" : "LoRA 目录，例如 ~/models/loras";
  input.setAttribute("aria-label", `新增${title}`);
  const button = makeButton("添加目录", "ghost small", () => {
    const value = input.value.trim();
    if (value === "") {
      setStatus("请填写目录路径");
      input.focus();
      return;
    }
    if (list.includes(value)) {
      setStatus("目录已在列表中");
      return;
    }
    list.push(value);
    if (key === "models") {
      const child = childLoras(value);
      if (!loras.includes(child)) {
        loras.push(child);
      }
    }
    input.value = "";
    render();
    setStatus(`已添加${title}目录，保存后生效`);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      button.click();
    }
  });
  add.append(input, button);
  section.append(add);
  return section;
}

function render() {
  body.innerHTML = "";
  if (view === null) {
    body.append(create("p", "resource-empty", "正在读取目录设置…"));
    return;
  }

  const source = create("div", "directory-source");
  source.append(
    create("strong", "", view.customized ? "已使用界面保存的目录" : "正在使用环境变量或内置默认目录"),
    create("span", "hint", "保存后立即生效；恢复默认会回到启动时的环境变量或内置路径。"),
  );
  body.append(source);
  body.append(directoryEditor({
    title: "模型目录",
    hint: "按顺序扫描；第一项用于模型下载与安装。",
    key: "models",
  }));

  const loraSection = directoryEditor({
    title: "LoRA 目录",
    hint: "第一项用于本机导入与 Civitai 下载；额外目录以 @序号/ 标识。",
    key: "loras",
  });
  const sync = makeButton("按模型目录重建 LoRA 目录", "ghost tiny", () => {
    if (!window.confirm("按当前模型目录重建 LoRA 目录？现有自定义 LoRA 目录顺序会被替换。")) {
      return;
    }
    loras = [...new Set(models.map(childLoras))];
    render();
    setStatus("LoRA 目录已按模型目录重建，保存后生效");
  });
  loraSection.querySelector(".directory-section-head").append(sync);
  body.append(loraSection);
}

async function load() {
  setStatus("正在读取目录设置…");
  try {
    const payload = await getJson("/api/directories");
    view = payload;
    models = [...payload.models];
    loras = [...payload.loras];
    render();
    setStatus(payload.customized ? "已读取界面保存的目录" : "已读取默认目录");
  } catch (error) {
    setStatus(`目录设置读取失败：${error.message}`);
    body.innerHTML = "";
    body.append(create("p", "resource-empty", error.message));
  }
}

async function save() {
  if (busy) {
    return;
  }
  busy = true;
  saveButton.disabled = true;
  resetButton.disabled = true;
  setStatus("正在保存并刷新资源索引…");
  try {
    const payload = await postJson("/api/directories/save", { models, loras });
    view = payload;
    models = [...payload.models];
    loras = [...payload.loras];
    render();
    setStatus("目录已保存，资源索引已刷新");
    document.dispatchEvent(new CustomEvent("model-files-changed"));
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
    document.dispatchEvent(new CustomEvent("loras-changed"));
  } catch (error) {
    setStatus(`保存失败：${error.message}`);
  } finally {
    busy = false;
    saveButton.disabled = false;
    resetButton.disabled = false;
  }
}

async function reset() {
  if (busy || !window.confirm("恢复默认目录？界面保存的目录配置会被删除。")) {
    return;
  }
  busy = true;
  saveButton.disabled = true;
  resetButton.disabled = true;
  setStatus("正在恢复默认目录…");
  try {
    const payload = await postJson("/api/directories/reset");
    view = payload;
    models = [...payload.models];
    loras = [...payload.loras];
    render();
    setStatus("已恢复默认目录，资源索引已刷新");
    document.dispatchEvent(new CustomEvent("model-files-changed"));
    document.dispatchEvent(new CustomEvent("model-catalog-changed"));
    document.dispatchEvent(new CustomEvent("loras-changed"));
  } catch (error) {
    setStatus(`恢复失败：${error.message}`);
  } finally {
    busy = false;
    saveButton.disabled = false;
    resetButton.disabled = false;
  }
}

export function startDirectories() {
  saveButton.addEventListener("click", () => {
    void save();
  });
  resetButton.addEventListener("click", () => {
    void reset();
  });
  registerSettingsSection("directories", load);
}
