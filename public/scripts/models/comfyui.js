// ComfyUI 模型库：浏览 ComfyUI Manager 目录并查看下载状态。
//
// 目录与文件状态来自服务端；下载进入统一下载管理器，成员可以提交下载申请。
// 搜索、类型筛选与已安装筛选只更新本地列表，不触发整个模型页重新渲染。
// 实现拆分在 ./comfyui/ 下，本文件仅作为对外入口。

export { buildComfyuiSection } from "./comfyui/section.js";
