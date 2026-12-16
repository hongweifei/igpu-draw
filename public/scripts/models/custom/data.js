// 自定义模型数据的读取，以及保存/删除后的目录与通道同步。
import { getJson } from "../../core/api.js";
import { applyPresetDefaults, loadCatalog } from "../../generation/catalog/model-select.js";
import { syncChannel } from "../../generation/catalog/sync.js";
import { state } from "../../core/store.js";
import { modelState } from "../state.js";

export async function ensureCustomData() {

  const [payload, workflowPayload, models] = await Promise.all([
    getJson("/api/models/custom"),
    getJson("/api/workflows"),
    getJson("/api/models"),
  ]);
  const workflowItems = Array.isArray(workflowPayload.items) ? workflowPayload.items : [];
  modelState.customView = {
    items: Array.isArray(payload.items) ? payload.items : [],
    workflows: workflowItems.map((item) => item.name),
    workflowItems,
  };
  modelState.baseView = models;
}

export async function reloadAfterCustomChange(touchedId = null) {
  const changed = await loadCatalog();
  if (changed || (touchedId !== null && touchedId === state.presetId)) {
    applyPresetDefaults();
  }
  await syncChannel();
  document.dispatchEvent(new CustomEvent("model-base-stale"));
}
