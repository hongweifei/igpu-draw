// 读取 LoRA 管理清单。
import { getJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { statusText } from "../shared.js";
import { modelState } from "../state.js";
import { renderLoras } from "./view.js";

export async function loadLoras({ offset = 0, append = false, refresh = false } = {}) {

  const ticket = ++modelState.loraRequest;
  statusText("正在读取 LoRA 清单…");
  try {
    const query = new URLSearchParams({
      offset: String(offset),
      limit: "100",
      q: modelState.loraFilter,
    });
    if (refresh) {
      query.set("refresh", "1");
    }
    const payload = await getJson(`/api/loras/manage?${query.toString()}`);
    if (ticket !== modelState.loraRequest) {
      return;
    }
    if (typeof payload.platform === "string") {
      modelState.platform = payload.platform;
    }
    const previous = append ? (modelState.loraView?.items ?? []) : [];
    modelState.loraView = {
      ...payload,
      items: append ? [...previous, ...payload.items] : payload.items,
    };
    if (modelState.activeTab === "loras") {
      renderLoras();
      statusText("LoRA 清单已更新");
    }
  } catch (error) {
    statusText(`LoRA 清单读取失败：${error.message}`);
    setStatus("LoRA 清单读取失败", error.message);
  }
}
