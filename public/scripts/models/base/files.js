// 模型文件区：根目录分组、文件分页与导入/上传操作。
import { getJson, postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { attachModelFile } from "../attach.js";
import { formatBytes } from "../../core/format.js";
import { badge, sectionTitle, statusText } from "../shared.js";

export const fileViews = new Map();

function buildModelRow(item, root) {
  const row = create("div", "resource-file");
  const copy = create("div", "resource-file-copy");
  const title = create("strong", "", item.label);
  copy.append(title);
  copy.append(create("code", "resource-path", item.path));
  const meta = [formatBytes(item.bytes), item.format.toUpperCase(), item.architecture, item.title]
    .filter((value) => typeof value === "string" && value !== "")
    .join(" · ");
  if (meta !== "") {
    copy.append(create("span", "resource-meta", meta));
  }
  if (item.extra === true) {
    copy.append(create("span", "resource-meta", `额外路径 · ${item.sourceDirectory ?? ""}`));
  }
  if ((item.usedBy ?? []).length > 0) {
    const used = create("span", "resource-tags");
    for (const label of item.usedBy) {
      used.append(badge(label, "used"));
    }
    copy.append(used);
  }
  row.append(copy);

  if ((item.extra !== true || root.id === "workbench") && item.usedBy.length === 0) {
    const needsSetup = root.id === "comfyui" && item.category !== "checkpoints";
    const attach = makeButton(needsSetup ? "配置运行方式" : "接入", "ghost tiny", async () => {
      attach.disabled = true;
      try {
        const result = await attachModelFile({
          root: root.id,
          path: item.path,
          label: item.label,
          family: item.label,
        });
        if (result.opened === true) {
          attach.disabled = false;
        }
      } catch (error) {
        attach.disabled = false;
        statusText(`接入失败：${error.message}`);
        setStatus("模型接入失败", error.message);
        showToast("模型接入失败", { detail: error.message, kind: "error" });
      }
    });
    attach.title = needsSetup
      ? `文件已下载到 ComfyUI；如需在 iGPU Draw 中使用，请配置匹配的 CLIP、VAE 与 API 工作流`
      : `把 ${item.path} 接入为运行方式`;
    row.append(attach);
  }

  if (isAdmin() && item.extra !== true) {
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      const confirmed = window.confirm(
        `删除模型文件？\n\n${root.label}：${item.path}\n\n只删除该模型目录中的文件，下载缓存不会删除。此操作无法撤销。`,
      );
      if (!confirmed) {
        return;
      }
      remove.disabled = true;
      postJson("/api/models/delete", { root: root.id, path: item.path })
        .then(() => {
          statusText(`已删除：${item.path}`);
          setStatus("模型已删除", item.path);
          return loadBase();
        })
        .catch((error) => {
          remove.disabled = false;
          statusText(`删除失败：${error.message}`);
          setStatus("模型删除失败", error.message);
        });
    });
    row.append(remove);
  }
  return row;
}

function buildRootSection(root) {
  const section = create("section", "resource-root");
  const head = create("div", "resource-root-head");
  head.append(create("strong", "", root.label));
  head.append(
    badge(
      root.available ? (root.primaryExists ? "可用" : "额外路径可用") : "未找到",
      root.available ? "ready" : "missing",
    ),
  );
  head.append(
    create(
      "span",
      "resource-meta",
      `${root.count} 个 · ${formatBytes(root.totalBytes)} · ${root.directory}`,
    ),
  );
  if (root.available && isAdmin()) {
    const open = makeButton("打开目录", "ghost tiny", async () => {
      open.disabled = true;
      try {
        const result = await postJson("/api/models/open", { root: root.id });
        statusText("已在文件管理器中打开", result.directory ?? root.directory);
      } catch (error) {
        statusText(`无法打开目录：${error.message}`);
      } finally {
        open.disabled = false;
      }
    });
    open.title = `在系统文件管理器中打开 ${root.directory}`;
    head.append(open);
  }
  section.append(head);
  if (!root.available) {
    section.append(create("p", "hint", "该推理引擎没有暴露模型目录。"));
    return section;
  }
  const extraDirectories = (root.directories ?? []).slice(1);
  if (extraDirectories.length > 0) {
    const extras = create("div", "resource-extra-paths");
    extras.append(create("span", "resource-meta", "额外模型目录"));
    for (const directory of extraDirectories) {
      extras.append(create("code", "resource-path", directory));
    }
    section.append(extras);
  }
  if (root.extraPaths.length > 0) {
    const extras = create("div", "resource-extra-paths");
    extras.append(create("span", "resource-meta", "额外搜索路径"));
    for (const extra of root.extraPaths) {
      extras.append(create("code", "resource-path", `${extra.category} → ${extra.directory}`));
    }
    section.append(extras);
  }
  if (!root.primaryExists) {
    section.append(create("p", "hint", "主模型目录不存在；额外搜索路径仍可提供模型，安装会创建主目录。"));
  }
  if (root.count === 0) {
    section.append(create("p", "resource-empty", "这个模型目录为空。"));
    return section;
  }

  const state = fileViews.get(root.id) ?? {
    q: "",
    category: "",
    items: [],
    offset: 0,
    total: root.count,
    nextOffset: 0,
    ticket: 0,
  };
  fileViews.set(root.id, state);

  const filters = create("div", "resource-filters");
  const chips = create("div", "chips");
  for (const category of [{ id: "", label: "全部", count: root.count }, ...root.categories]) {
    const chip = create("button", "chip", category.label);
    chip.type = "button";
    chip.dataset.category = category.id;
    chip.append(create("span", "counter", String(category.count)));
    chip.classList.toggle("active", state.category === category.id);
    chip.addEventListener("click", () => {
      if (state.category === category.id) {
        return;
      }
      state.category = category.id;
      state.items = [];
      state.offset = 0;
      state.nextOffset = 0;
      list.innerHTML = "";
      renderChips();
      void loadFilePage(root, state, list, more, count, true);
    });
    chips.append(chip);
  }
  const renderChips = () => {
    for (const chip of chips.children) {
      const id = chip.dataset.category;
      chip.classList.toggle("active", state.category === id);
    }
  };
  filters.append(chips);
  section.append(filters);

  const toolbar = create("div", "resource-file-toolbar");
  const search = create("input");
  search.type = "search";
  search.className = "search";
  search.placeholder = "搜索文件名、标题或架构";
  search.value = state.q;
  const count = create("span", "resource-meta", "");
  toolbar.append(search, count);
  section.append(toolbar);

  const list = create("div", "resource-file-list");
  section.append(list);
  const more = makeButton("加载更多", "ghost small", () => {
    void loadFilePage(root, state, list, more, count, false);
  });
  more.hidden = true;
  section.append(more);

  let timer = null;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.q = search.value;
      state.items = [];
      state.offset = 0;
      state.nextOffset = 0;
      list.innerHTML = "";
      void loadFilePage(root, state, list, more, count, true);
    }, 250);
  });

  void loadFilePage(root, state, list, more, count, true);
  return section;
}

function renderFileItems(list, items, root) {
  list.innerHTML = "";
  const groups = new Map();
  for (const item of items) {
    const label = item.categoryLabel ?? "其他";
    const group = groups.get(label) ?? [];
    group.push(item);
    groups.set(label, group);
  }
  for (const [label, groupItems] of groups) {
    const group = create("div", "resource-category");
    const head = create("div", "resource-category-head");
    head.append(create("strong", "", label), create("span", "counter", String(groupItems.length)));
    group.append(head);
    for (const item of groupItems) {
      group.append(buildModelRow(item, root));
    }
    list.append(group);
  }
}

async function loadFilePage(root, state, list, more, count, reset) {
  if (state.nextOffset === null) {
    return;
  }
  const ticket = ++state.ticket;
  more.disabled = true;
  more.textContent = "正在读取…";
  try {
    const query = new URLSearchParams({
      root: root.id,
      offset: String(reset ? 0 : state.offset),
      limit: "50",
      q: state.q,
      category: state.category,
    });
    const payload = await getJson(`/api/models/files?${query.toString()}`);
    if (ticket !== state.ticket) {
      return;
    }
    state.items = reset ? payload.items : [...state.items, ...payload.items];
    state.offset = payload.offset + payload.items.length;
    state.total = payload.total;
    state.nextOffset = payload.nextOffset;
    renderFileItems(list, state.items, root);
    count.textContent = `已加载 ${state.items.length} / ${state.total}`;
    more.hidden = state.nextOffset === null;
    more.textContent = "加载更多";
  } catch (error) {
    count.textContent = `读取失败：${error.message}`;
  } finally {
    more.disabled = false;
  }
}
export function buildFilesSection(allRoots) {
  const fragment = document.createDocumentFragment();
  fragment.append(sectionTitle("模型文件", "工作台与 ComfyUI 分别管理"));
  for (const root of allRoots) {
    fragment.append(buildRootSection(root));
  }
  return fragment;
}
