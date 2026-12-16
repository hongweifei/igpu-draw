// ComfyUI 模型库分区：提示、筛选工具栏与分页目录列表。
import { isAdmin } from "../../core/session.js";
import { create, makeButton } from "../../core/ui.js";
import { sectionHeader, sectionTitle, statusText } from "../shared.js";
import { modelState } from "../state.js";
import { buildCatalogList, filterEntries, typeOptions } from "./catalog.js";
import { buildComfyuiExtensions } from "./extensions.js";
import { openComfyDirectory, openDownloads, setComfyPath } from "./tasks.js";

export function buildComfyuiSection() {
  const view = modelState.comfyView;
  const fragment = document.createDocumentFragment();
  if (view === null) {
    fragment.append(sectionTitle("ComfyUI 模型库", "正在读取 ComfyUI Manager 模型目录…"));
    fragment.append(buildComfyuiExtensions());
    fragment.append(create("p", "resource-empty", "正在读取模型目录。"));
    return fragment;
  }
  if (view.error) {
    const actions = isAdmin()
      ? [makeButton("设置 ComfyUI 路径", "primary small", setComfyPath)]
      : [];
    fragment.append(sectionHeader("ComfyUI 模型库", "ComfyUI 模型目录管理", actions));
    fragment.append(buildComfyuiExtensions());
    fragment.append(create("p", "resource-empty", view.error));
    return fragment;
  }
  const entries = Array.isArray(view.entries) ? view.entries : [];
  const installedCount = entries.filter((entry) => entry.installed).length;
  const manager = view.manager ?? {};
  const templateCount = Number(manager.templateCount) || 0;
  const nunchakuCount = entries.filter((entry) => entry.origin === "nunchaku").length;
  const actions = [];
  if (view.root?.available && isAdmin()) {
    actions.push(makeButton("打开模型目录", "ghost small", () => {
      void openComfyDirectory().catch((error) => {
        statusText(`无法打开模型目录：${error.message}`);
      });
    }));
  }
  if (isAdmin()) {
    actions.push(makeButton("下载管理器", "ghost small", openDownloads));
  }
  const sources = [
    manager.available ? "ComfyUI Manager" : "",
    templateCount > 0 ? "ComfyUI 工作流模板" : "",
    nunchakuCount > 0 ? "Nunchaku 官方模型" : "",
  ].filter((value) => value !== "");
  fragment.append(sectionHeader(
    "ComfyUI 模型库",
    sources.length > 0
      ? `来自 ${sources.join(" 与 ")}，直接下载到 ComfyUI 模型目录；已安装 ${installedCount} 个。`
      : "未找到 ComfyUI Manager 模型目录或工作流模板，请启动一次 ComfyUI 后刷新。",
    actions,
  ));
  fragment.append(buildComfyuiExtensions());
  if (!view.root?.available) {
    const notice = create("div", "resource-notice");
    notice.append(create("p", "", "ComfyUI 模型目录当前不可用。安装目录创建后，模型会自动出现在这里。"));
    if (isAdmin()) {
      notice.append(makeButton("设置 ComfyUI 路径", "primary small", setComfyPath));
    }
    fragment.append(notice);
  }
  if (!manager.available && templateCount === 0 && nunchakuCount === 0) {
    const notice = create("div", "resource-notice");
    notice.append(create(
      "p",
      "",
      "ComfyUI Manager 的模型目录与工作流模板都没有找到；可以启动一次 ComfyUI 后再刷新。",
    ));
    fragment.append(notice);
  }

  fragment.append(sectionTitle("模型目录", "按类型、基础模型与安装状态筛选"));
  const options = typeOptions(entries);
  if (modelState.comfyType !== "" && !options.some((option) => option.type === modelState.comfyType)) {
    modelState.comfyType = "";
  }
  const filters = create("div", "resource-file-toolbar");
  const search = create("input");
  search.type = "search";
  search.className = "search";
  search.placeholder = "搜索模型名称、基础模型或文件名";
  search.value = modelState.comfyQuery;
  const typeSelect = create("select");
  const allTypes = create("option", "", "全部类型");
  allTypes.value = "";
  typeSelect.append(allTypes);
  for (const option of options) {
    const item = create("option", "", `${option.label} · ${option.count}`);
    item.value = option.type;
    typeSelect.append(item);
  }
  typeSelect.value = modelState.comfyType;
  const installedLabel = create("label", "resource-meta");
  const installedInput = create("input");
  installedInput.type = "checkbox";
  installedInput.checked = modelState.comfyInstalledOnly;
  installedLabel.append(installedInput, create("span", "", "仅看已安装"));
  filters.append(search, typeSelect, installedLabel);
  fragment.append(filters);

  const count = create("span", "resource-meta", "");
  fragment.append(count);
  const list = create("div");
  fragment.append(list);
  const more = makeButton("加载更多", "ghost small", () => {
    modelState.comfyLimit += 60;
    render();
  });
  fragment.append(more);

  let timer = null;
  function render() {
    const filtered = filterEntries(entries);
    const shown = filtered.slice(0, modelState.comfyLimit);
    list.innerHTML = "";
    list.append(buildCatalogList(shown));
    count.textContent = `显示 ${shown.length} / ${filtered.length} 个模型`;
    more.hidden = shown.length >= filtered.length;
  }
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      modelState.comfyQuery = search.value;
      modelState.comfyLimit = 60;
      render();
    }, 200);
  });
  typeSelect.addEventListener("change", () => {
    modelState.comfyType = typeSelect.value;
    modelState.comfyLimit = 60;
    render();
  });
  installedInput.addEventListener("change", () => {
    modelState.comfyInstalledOnly = installedInput.checked;
    modelState.comfyLimit = 60;
    render();
  });
  render();
  return fragment;
}
