// 模型站点详情弹层。
import { getJson } from "../../core/api.js";
import { el } from "../../core/dom.js";
import { create } from "../../core/ui.js";
import { formatCount, formatSizeKB } from "../../core/format.js";
import { authHeaders } from "./prefs.js";
import { previewMode } from "./state.js";

function detailFact(label, value) {

  const row = create("div", "lora-detail-fact");
  row.append(create("dt", "", label), create("dd", "", String(value)));
  return row;
}

function renderDetail(entry, model) {
  el.modelDetailTitle.textContent = model.name === "" ? `模型 ${model.id}` : model.name;
  el.modelDetailSubtitle.textContent = [
    model.creator,
    model.type,
    model.nsfw ? "NSFW" : "SFW",
    model.downloads > 0 ? `${formatCount(model.downloads)} 次下载` : "",
    model.thumbs > 0 ? `${formatCount(model.thumbs)} 点赞` : "",
  ].filter((value) => value !== "").join(" · ");
  el.modelDetailSubtitle.hidden = el.modelDetailSubtitle.textContent === "";
  el.modelDetailSource.textContent = `模型编号 ${model.id}`;
  el.modelDetailLink.href = model.pageUrl;
  el.modelDetailBody.innerHTML = "";

  const overview = create("div", "site-detail-overview");
  const preview = create("div", "site-detail-preview");
  if (model.preview !== null && model.preview !== undefined && (model.nsfw !== true || previewMode === "direct" || entry.revealed === true)) {
    const image = create("img");
    image.src = model.preview;
    image.alt = model.name;
    image.addEventListener("error", () => {
      if (model.previewFallback !== null && model.previewFallback !== undefined && !image.src.endsWith(model.previewFallback)) {
        image.src = model.previewFallback;
        return;
      }
      image.replaceWith(create("span", "hint", "预览图加载失败"));
    });
    preview.append(image);
  } else {
    preview.append(create("span", "hint", model.nsfw === true && model.preview ? "NSFW 模型，预览在卡片中手动显示" : "没有预览图"));
  }

  const facts = create("dl", "lora-detail-facts");
  facts.append(detailFact("类型", model.type));
  facts.append(detailFact("作者", model.creator));
  facts.append(detailFact("下载量", model.downloads > 0 ? formatCount(model.downloads) : ""));
  facts.append(detailFact("点赞", model.thumbs > 0 ? formatCount(model.thumbs) : ""));
  facts.append(detailFact("基础模型", [...new Set(model.versions.map((version) => version.baseModel).filter((value) => value !== ""))].join(" / ")));
  facts.append(detailFact("授权", model.licenseText));
  overview.append(preview, facts);
  el.modelDetailBody.append(overview);

  if (model.tags.length > 0) {
    const tags = create("section", "lora-detail-section");
    tags.append(create("h4", "", "标签"));
    const list = create("div", "model-detail-tags");
    for (const tag of model.tags) {
      list.append(create("span", "resource-badge channel", tag));
    }
    tags.append(list);
    el.modelDetailBody.append(tags);
  }

  if (model.description !== "") {
    const description = create("section", "lora-detail-section");
    description.append(create("h4", "", "简介"));
    description.append(create("p", "model-detail-description", model.description));
    el.modelDetailBody.append(description);
  }

  const versions = create("section", "lora-detail-section");
  versions.append(create("h4", "", `版本与文件 · ${model.versions.length}`));
  const list = create("div", "model-detail-versions");
  for (const version of model.versions) {
    const block = create("div", "model-detail-version");
    const head = create("div", "model-detail-version-head");
    head.append(create("strong", "", version.name === "" ? "未命名版本" : version.name));
    if (version.baseModel !== "") {
      head.append(create("span", "hint", version.baseModel));
    }
    block.append(head);
    for (const file of version.files) {
      const row = create("div", "model-detail-file");
      const name = create("code", "resource-path", file.name);
      const meta = create("span", "hint", [
        formatSizeKB(file.sizeKB),
        file.installed ? "已有同名文件" : "",
      ].filter((value) => value !== "").join(" · "));
      row.append(name, meta);
      block.append(row);
    }
    list.append(block);
  }
  versions.append(list);
  el.modelDetailBody.append(versions);
  el.modelDetailBody.scrollTop = 0;
}

export async function openModelDetail(entry) {
  el.modelDetailOverlay.hidden = false;
  el.modelDetailTitle.textContent = entry.model.name;
  el.modelDetailSubtitle.textContent = "正在读取详情…";
  el.modelDetailSubtitle.hidden = false;
  el.modelDetailBody.innerHTML = "";
  el.modelDetailBody.append(create("p", "hint", "正在读取 Civitai 详情…"));
  el.modelDetailLink.removeAttribute("href");
  el.modelDetailClose.focus();
  if (entry.detail !== undefined) {
    renderDetail(entry, entry.detail);
    return;
  }
  try {
    const params = new URLSearchParams({
      id: String(entry.model.id),
      proxy: el.modelSiteProxy.checked ? "true" : "false",
      allowMirror: el.modelSiteMirror.checked ? "true" : "false",
    });
    const detail = await getJson(`/api/models/site/detail?${params.toString()}`, {
      headers: authHeaders(),
    });
    if (detail === null) {
      throw new Error("模型不存在");
    }
    entry.detail = detail;
    renderDetail(entry, detail);
  } catch (error) {
    el.modelDetailSubtitle.textContent = "详情读取失败";
    el.modelDetailBody.innerHTML = "";
    el.modelDetailBody.append(create("p", "site-download-state error", error.message));
  }
}

export function closeModelDetail() {
  el.modelDetailOverlay.hidden = true;
  el.modelDetailBody.innerHTML = "";
}
