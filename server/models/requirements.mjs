// 预设依赖解析：按通道把预设配置映射到模型根目录中的文件或目录。
//
// ComfyUI 预设不再拿工作台同名文件冒充 ComfyUI 模型；这里只判断存在性与
// 来源，不读取文件内容。

import { statSync } from "node:fs";
import { findModelInRoot, rootForPreset } from "./roots.mjs";
import { openvinoModelReady } from "./openvino/paths.mjs";
import { sourceForPath } from "./sources.mjs";

function requirement(role, relative, root) {
  let present = false;
  let bytes = 0;
  let foundDirectory = root?.directory ?? "";
  let foundLabel = "";
  if (root !== null && root.available) {
    const found = findModelInRoot(root, relative);
    if (found !== null) {
      try {
        const info = statSync(found.file);
        present = info.isFile();
        bytes = present ? info.size : 0;
        foundDirectory = found.directory;
        foundLabel = found.label;
      } catch {
        present = false;
      }
    }
  }
  const source = sourceForPath(relative);
  return {
    role,
    path: relative,
    present,
    bytes,
    foundDirectory,
    foundLabel,
    root: root?.id ?? "comfyui",
    rootLabel: root?.label ?? "ComfyUI 模型",
    rootDirectory: root?.directory ?? "",
    rootAvailable: root?.available === true,
    sourceId: source?.id ?? null,
  };
}

function directoryRequirement(role, relative, root) {
  let present = false;
  let foundDirectory = root?.directory ?? "";
  let foundLabel = "";
  if (root !== null && root.available && openvinoModelReady(relative)) {
    present = true;
    foundLabel = relative;
  }
  const source = sourceForPath(relative);
  return {
    role,
    path: relative,
    present,
    bytes: 0,
    foundDirectory,
    foundLabel,
    root: root?.id ?? "openvino",
    rootLabel: root?.label ?? "OpenVINO 模型",
    rootDirectory: root?.directory ?? "",
    rootAvailable: root?.available === true,
    sourceId: source?.id ?? null,
    directory: true,
    managed: true,
  };
}

export function presetRequirements(preset, roots) {
  const config = preset.config;
  const rootId = rootForPreset(preset);
  const root = roots.get(rootId) ?? null;
  if (preset.channel === "thenoise") {
    const requirements = [
      requirement("扩散模型", config.dit, root),
      requirement("文本编码器", config.textEncoder, root),
      requirement("VAE", config.vae, root),
    ];
    for (const [role, label] of [
      ["ditLow", "低噪扩散模型"],
      ["audioVae", "音频 VAE"],
      ["spatialUpscaler", "空间上采样器"],
      ["textProjection", "文本投影"],
    ]) {
      if (typeof config[role] === "string" && config[role] !== "") {
        requirements.push(requirement(label, config[role], root));
      }
    }
    return requirements;
  }
  if (preset.channel === "comfyui") {
    if (config.workflowOnly === true) {
      return [];
    }
    if (config.checkpoint !== undefined) {
      return [requirement("检查点", `checkpoints/${config.checkpoint}`, root)];
    }
    const requirements = [
      requirement("扩散模型", `diffusion_models/${config.unet}`, root),
      requirement("文本编码器", `text_encoders/${config.clip}`, root),
    ];
    if (typeof config.clip2 === "string" && config.clip2 !== "") {
      requirements.push(requirement("第二文本编码器", `text_encoders/${config.clip2}`, root));
    }
    requirements.push(requirement("VAE", `vae/${config.vae}`, root));
    return requirements;
  }
  if (preset.channel === "sd-cpp" && config.models !== undefined) {
    return Object.entries(config.models).map(([role, file]) => requirement(role, file, root));
  }
  if (preset.channel === "openvino") {
    return [directoryRequirement("OpenVINO 模型目录", config.model, root)];
  }
  return [];
}
