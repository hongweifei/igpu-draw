// 读取 LoRA 管理清单：只更新数据与错误状态，界面渲染由调用方负责。
import { getJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { statusText } from "../shared.js";
import { modelState } from "../state.js";

export async function fetchLoras({ offset = 0, append = false, refresh = false } = {}) {
  const ticket = ++modelState.loraRequest;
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
      return null;
    }
    if (typeof payload.platform === "string") {
      modelState.platform = payload.platform;
    }
    const previous = append ? (modelState.loraView?.items ?? []) : [];
    modelState.loraView = {
      ...payload,
      items: append ? [...previous, ...payload.items] : payload.items,
    };
    return payload;
  } catch (error) {
    statusText(`LoRA 清单读取失败：${error.message}`);
    setStatus("LoRA 清单读取失败", error.message);
    return null;
  }
}
