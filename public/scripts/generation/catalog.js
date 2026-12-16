// 模型目录、通道能力与界面提示。
//
// 通道、参考图上限、蒙版与固定步数都由服务端目录给出，前端只做同一套判断：
// 通道接不住当前请求时说明原因并禁用生成，不存在悄悄换通道的做法。
// 实现拆分在 ./catalog/ 下，本文件仅作为对外入口。

export {
  channelLabel,
  resolveChannel,
} from "./catalog/channels.js";
export {
  applyCurrentModelProfile,
  applyPresetDefaults,
  loadCatalog,
  selectModelPreset,
} from "./catalog/model-select.js";
export { renderSizeChips, syncControls } from "./catalog/controls.js";
export { refreshLoras, syncChannel, syncUi } from "./catalog/sync.js";
