// 模型站点模块间共享的可变状态。
export const cards = [];
export let opened = false;
export let previewMode = "manual";
export let roots = [];

export function setOpened(value) {
  opened = value;
}

export function setPreviewMode(value) {
  previewMode = value;
}

export function setRoots(value) {
  roots = value;
}
