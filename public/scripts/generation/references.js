// 多参考图：添加、排序、移除、尺寸匹配，以及供请求使用的 base64 列表。
//
// 第一张参考图是图生图底图。参考图在请求前统一限制长边并缓存编码结果，
// 避免把手机原图或截图原样送进推理后端。
// 实现拆分在 ./references/ 下，本文件仅作为对外入口。

export { addReferences, clearReferences } from "./references/list.js";
export { renderReferences } from "./references/render.js";
export { matchReferenceSize, referenceBase64List } from "./references/size.js";
