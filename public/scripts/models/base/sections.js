// 模型页签来源映射与导入/安装分区。
import { isAdmin } from "../../core/session.js";

import { buildCustomInstall } from "../install/custom.js";
import { buildImportInstall } from "../install/import.js";
import { buildOpenvinoConvert } from "../install/openvino.js";
import { buildRepositoryInstall } from "../install/repository.js";
import { sectionTitle } from "../shared.js";
import { modelState } from "../state.js";

export function sourceMap() {

  return new Map((modelState.baseView?.sources ?? []).map((source) => [source.id, source]));
}
export function buildInstallSection(allRoots) {
  const fragment = document.createDocumentFragment();
  if (!isAdmin()) {
    fragment.append(sectionTitle("导入模型", "从浏览器上传或本机路径导入模型文件"));
    fragment.append(buildImportInstall(allRoots));
    return fragment;
  }
  fragment.append(sectionTitle("导入与安装", "本地导入、仓库下载与自定义运行方式"));
  fragment.append(buildImportInstall(allRoots));
  fragment.append(buildRepositoryInstall(allRoots));
  fragment.append(buildCustomInstall(allRoots));
  fragment.append(buildOpenvinoConvert());
  return fragment;
}
