// 参考图对外操作：修改集合后同步界面、通道与 LoRA 清单。
import { syncChannel } from "../catalog/sync.js";
import { addReferences as addToCollection, clearReferences as clearCollection } from "./collection.js";
import { renderReferences } from "./render.js";

export function addReferences(files) {
  if (!addToCollection(files)) {
    return;
  }
  renderReferences();
  void syncChannel();
}

export function clearReferences() {
  if (!clearCollection()) {
    return;
  }
  renderReferences();
  void syncChannel();
}
