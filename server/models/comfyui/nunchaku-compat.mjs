// Nunchaku 与 ComfyUI 0.48+ 的兼容补丁：新版 ModelPatcher 会传递 fast_disk，
// 旧版 ZImageModelPatcher 构造器未接收该参数，启动前自动补齐。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const PLUGIN_DIRECTORIES = [
  "ComfyUI-nunchaku",
  "comfyui-nunchaku",
  "nunchaku_nodes",
  "ComfyUI-nunchaku-rocm",
  "comfyui-nunchaku-rocm",
  "nunchaku_rocm_nodes",
];

const LEGACY_SIGNATURE = "def __init__(self, model, load_device, offload_device, size=0, weight_inplace_update=False):";
const UPDATED_SIGNATURE = "def __init__(self, model, load_device, offload_device, size=0, weight_inplace_update=False, fast_disk=False):";
const LEGACY_SUPER = "super().__init__(model, load_device, offload_device, size, weight_inplace_update=False)";
const UPDATED_SUPER = "super().__init__(model, load_device, offload_device, size, weight_inplace_update=False, fast_disk=fast_disk)";

export function applyNunchakuCompatibility(home) {
  if (typeof home !== "string" || home === "") {
    return false;
  }
  const comfyPatcher = path.join(home, "comfy", "model_patcher.py");
  if (!existsSync(comfyPatcher)) {
    return false;
  }
  let comfySource;
  try {
    comfySource = readFileSync(comfyPatcher, "utf8");
  } catch {
    return false;
  }
  if (!comfySource.includes("fast_disk=False")) {
    return false;
  }
  let changed = false;
  for (const directory of PLUGIN_DIRECTORIES) {
    const file = path.join(home, "custom_nodes", directory, "model_patcher", "zimage.py");
    if (!existsSync(file)) {
      continue;
    }
    let source;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!source.includes(LEGACY_SIGNATURE) || !source.includes(LEGACY_SUPER)) {
      continue;
    }
    const updated = source
      .replace(LEGACY_SIGNATURE, UPDATED_SIGNATURE)
      .replace(LEGACY_SUPER, UPDATED_SUPER);
    if (updated !== source) {
      try {
        writeFileSync(file, updated);
        changed = true;
      } catch {
        continue;
      }
    }
  }
  return changed;
}
