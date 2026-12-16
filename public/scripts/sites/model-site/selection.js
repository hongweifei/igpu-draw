// 模型站点的版本/文件选择与站点状态文本。
import { el } from "../../core/dom.js";
import { roots } from "./state.js";

export function selectedVersion(entry) {
  return entry.model.versions[entry.versionIndex] ?? entry.model.versions[0];
}

export function selectedFile(entry) {
  const version = selectedVersion(entry);
  return version.files[entry.fileIndex] ?? version.files[0] ?? null;
}

export function defaultRoot() {
  return roots.find((root) => root.id === "comfyui" && root.available)?.id
    ?? roots.find((root) => root.available)?.id
    ?? "workbench";
}

export function defaultCategory(fileName) {
  return String(fileName).toLowerCase().endsWith(".gguf") ? "diffusion_models" : "checkpoints";
}

export function setStatusText(text) {
  el.modelSiteStatus.textContent = text;
}
