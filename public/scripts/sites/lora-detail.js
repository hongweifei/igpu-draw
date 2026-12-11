// LoRA 详情：站点条目与本地清单共用的完整信息面板。

import { el, setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { create } from "../core/ui.js";

let copyText = "";

function section(title, text) {
  const block = create("section", "lora-detail-section");
  block.append(create("h4", "", title));
  block.append(create("p", "", text));
  return block;
}

export function openLoraDetail({
  title,
  subtitle = "",
  facts = [],
  triggers = "",
  description = "",
  link = "",
  source = "",
  preview = "",
  previewFallback = "",
  previewNote = "",
}) {
  copyText = triggers;
  el.loraDetailTitle.textContent = title;
  el.loraDetailSubtitle.textContent = subtitle;
  el.loraDetailSubtitle.hidden = subtitle === "";
  el.loraDetailSource.textContent = source;
  el.loraDetailCopy.disabled = triggers === "";
  el.loraDetailBody.innerHTML = "";

  let factsList = null;
  if (facts.length > 0) {
    factsList = create("dl", "lora-detail-facts");
    for (const [label, value] of facts) {
      if (value === undefined || value === null || value === "") {
        continue;
      }
      const row = create("div", "lora-detail-fact");
      row.append(create("dt", "", label), create("dd", "", String(value)));
      factsList.append(row);
    }
  }

  if (preview !== "" || previewNote !== "") {
    const overview = create("div", "site-detail-overview");
    const previewBox = create("div", "site-detail-preview");
    if (preview !== "") {
      const image = create("img");
      image.src = preview;
      image.alt = title;
      image.addEventListener("error", () => {
        if (previewFallback !== "" && !image.src.endsWith(previewFallback)) {
          image.src = previewFallback;
          return;
        }
        image.replaceWith(create("span", "hint", "预览图加载失败"));
      });
      previewBox.append(image);
    } else {
      previewBox.append(create("span", "hint", previewNote));
    }
    overview.append(previewBox);
    if (factsList !== null) {
      overview.append(factsList);
    }
    el.loraDetailBody.append(overview);
  } else if (factsList !== null) {
    el.loraDetailBody.append(factsList);
  }

  const triggersBlock = create("section", "lora-detail-section");
  triggersBlock.append(create("h4", "", "完整触发词"));
  triggersBlock.append(
    create("p", "lora-detail-triggers", triggers === "" ? "没有公布触发词" : triggers),
  );
  el.loraDetailBody.append(triggersBlock);

  if (description !== "") {
    el.loraDetailBody.append(section("简介", description));
  }

  if (link !== "") {
    const linkRow = create("a", "resource-link", "打开来源页面");
    linkRow.href = link;
    linkRow.target = "_blank";
    linkRow.rel = "noopener noreferrer";
    el.loraDetailBody.append(linkRow);
  }

  el.loraDetailOverlay.hidden = false;
  el.loraDetailClose.focus();
}

export function closeLoraDetail() {
  el.loraDetailOverlay.hidden = true;
  el.loraDetailBody.innerHTML = "";
  copyText = "";
}

export function bindLoraDetail() {
  el.loraDetailClose.addEventListener("click", closeLoraDetail);
  el.loraDetailOverlay.addEventListener("click", (event) => {
    if (event.target === el.loraDetailOverlay) {
      closeLoraDetail();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.loraDetailOverlay.hidden) {
      closeLoraDetail();
    }
  });
  el.loraDetailCopy.addEventListener("click", async () => {
    if (copyText === "") {
      return;
    }
    try {
      await navigator.clipboard.writeText(copyText);
      showToast("触发词已复制", { kind: "success" });
    } catch (error) {
      setStatus("复制失败", error.message);
    }
  });
}
