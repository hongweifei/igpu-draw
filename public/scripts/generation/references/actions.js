// 参考图对外操作：修改集合后同步界面、通道与 LoRA 清单。
import { state } from "../../core/store.js";
import { syncChannel } from "../catalog/sync.js";
import {
  addReferences as addToCollection,
  clearReferences as clearCollection,
  moveReference as moveCollection,
  removeReference as removeCollection,
} from "./collection.js";
import { renderReferences } from "./render.js";

function refresh() {
  renderReferences();
  void syncChannel();
}

export function addReferences(files) {
  if (!addToCollection(files)) {
    return false;
  }
  refresh();
  return true;
}

export function clearReferences() {
  if (!clearCollection()) {
    return false;
  }
  refresh();
  return true;
}

export function removeReferenceAt(index) {
  if (!Number.isInteger(index) || index < 0 || index >= state.references.length) {
    return false;
  }
  if (!removeCollection(index)) {
    return false;
  }
  refresh();
  return true;
}

export function moveReferenceTo(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    return false;
  }
  if (!moveCollection(from, to)) {
    return false;
  }
  refresh();
  return true;
}

export function promoteReferenceAt(index) {
  return moveReferenceTo(index, 0);
}
