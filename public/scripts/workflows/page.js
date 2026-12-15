// 工作流主视图：在工作区中直接管理 ComfyUI 工作流。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";
import { create } from "../core/ui.js";
import { buildWorkflowLibrary, loadWorkflowItems } from "../models/workflows.js";
import { buildNunchakuInstallCard } from "../models/nunchaku-install.js";

let rendering = false;

function header(count) {
  const head = create("div", "view-head");
  const copy = create("div", "view-head-copy");
  copy.append(create("h2", "", "工作流"));
  head.append(copy, create("span", "counter", `${count} 个`));
  return head;
}

export async function renderWorkflowPage() {
  if (rendering) {
    return;
  }
  rendering = true;
  const container = el.workflowPage;
  if (container.childElementCount === 0) {
    container.replaceChildren(create("p", "resource-empty", "正在读取工作流…"));
  }
  try {
    const workflows = await loadWorkflowItems();
    container.replaceChildren(header(workflows.length), buildNunchakuInstallCard(), buildWorkflowLibrary());
  } catch (error) {
    container.replaceChildren(
      header(0),
      create("p", "resource-empty", `工作流读取失败：${error.message}`),
    );
  } finally {
    rendering = false;
  }
}

export function startWorkflowPage() {
  document.addEventListener("view-change", (event) => {
    if (event.detail === "workflows") {
      void renderWorkflowPage();
    }
  });
  document.addEventListener("workflows-changed", () => {
    if (state.view === "workflows") {
      void renderWorkflowPage();
    }
  });
}
