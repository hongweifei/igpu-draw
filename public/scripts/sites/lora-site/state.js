// LoRA 站点模块间共享的可变状态。
export let previewMode = "manual";
export const cards = [];
export const downloads = new Map();

export function setPreviewMode(value) {
  previewMode = value;
}

