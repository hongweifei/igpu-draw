// 基础模型安装：本地导入、直链下载、仓库安装与表单。
// 实现拆分在 ./install/ 下，本文件仅作为对外入口。

export { buildRequirement, focusInstall } from "./install/shared.js";
export { buildImportInstall } from "./install/import.js";
export { buildCustomInstall } from "./install/custom.js";
export { buildRepositoryInstall } from "./install/repository.js";
export { buildOpenvinoConvert } from "./install/openvino.js";
