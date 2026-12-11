// 模型文件接入：把已落位的检查点转成可直接使用的运行方式。
//
// 自动接入只覆盖 ComfyUI 检查点：检查点路径、通用文生图工作流与参数都能可靠推导。
// 组件模型、TheNoise 与 stable-diffusion.cpp 需要多个槽位或 recipe，界面会打开
// 预填路径的自定义模型表单，由用户确认运行方式。

import { statSync } from "node:fs";
import path from "node:path";
import { allPresets } from "../catalog.mjs";
import { saveCustomPreset } from "./custom.mjs";
import { rootById, safeModelPath } from "./roots.mjs";

function cleanText(value, maximum = 200) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export async function attachModelFile(body = {}) {
  const root = rootById(typeof body.root === "string" ? body.root : "workbench");
  const { target, relative } = safeModelPath(root, typeof body.path === "string" ? body.path : "");
  let info;
  try {
    info = statSync(target);
  } catch {
    throw new Error(`模型文件不存在：${relative}`);
  }
  if (!info.isFile()) {
    throw new Error(`模型路径不是文件：${relative}`);
  }
  if (root.id !== "comfyui" || !relative.startsWith("checkpoints/")) {
    throw new Error("该文件需要选择运行方式后接入");
  }

  const checkpoint = relative.slice("checkpoints/".length);
  const existing = allPresets().find(
    (preset) => preset.channel === "comfyui" && preset.config.checkpoint === checkpoint,
  );
  if (existing !== undefined) {
    return { attached: false, existing: true, preset: existing };
  }

  const fallback = path.basename(checkpoint, path.extname(checkpoint));
  const label = cleanText(body.label, 120) || fallback;
  const family = cleanText(body.family, 120) || label;
  const preset = await saveCustomPreset({
    label,
    channel: "comfyui",
    family,
    note: `从模型文件接入：${relative}`,
    promptStyle: "tags",
    steps: 20,
    cfgScale: 7,
    width: 1024,
    height: 1024,
    sizeMultiple: 64,
    maxSize: 2048,
    checkpoint,
  });
  return { attached: true, existing: false, preset };
}
