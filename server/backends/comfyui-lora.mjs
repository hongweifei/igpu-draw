// 把 LoRA 链接到 ComfyUI 工作流。
//
// 每个 LoRA 生成一个 LoraLoader 节点，模型与 CLIP 两条链依次串联，
// 再把工作流里所有对原始模型与 CLIP 的引用改接到最后一个 LoRA 节点。
// 模板必须在 meta 里声明模型与 CLIP 的来源节点，否则工作时直接报错，
// 不静默忽略用户选择的 LoRA。

import { loraLinkName } from "./comfyui-paths.mjs";
import { splitLoraId } from "../loras/paths.mjs";

function normalizeName(value) {
  return value.replace(/\\/g, "/").toLowerCase();
}

// 把 iGPU Draw 保存的文件标识对齐到 ComfyUI 实际报告的名称；
// 自动联接的名称带 igpu-draw/ 前缀，配置映射时则是不带前缀的根路径。
export function resolveLoraFiles(loras, names) {
  if (names === null || loras.length === 0) {
    return loras;
  }
  const byName = new Map(names.map((name) => [normalizeName(name), name]));
  return loras.map((lora) => {
    const file = typeof lora.file === "string" && lora.file !== "" ? lora.file : lora.id;
    const { index, relative } = splitLoraId(lora.id);
    const candidates = [file, lora.id, `${loraLinkName(index)}/${relative}`];
    const match = candidates
      .map((candidate) => byName.get(normalizeName(candidate)))
      .find((name) => name !== undefined);
    return { ...lora, file: match ?? file };
  });
}

export function applyLoras(workflow, meta, loras) {
  if (loras.length === 0) {
    return {
      model: meta.loraModel === undefined ? null : [meta.loraModel, 0],
      clip: meta.loraClip === undefined ? null : [meta.loraClip, meta.loraClipOutput ?? 0],
    };
  }
  const modelNode = meta.loraModel;
  const clipNode = meta.loraClip;
  const clipOutputIndex = meta.loraClipOutput ?? 0;
  if (modelNode === undefined || clipNode === undefined) {
    throw new Error("当前 ComfyUI 工作流没有配置 LoRA 接入点");
  }

  const nodes = Object.values(workflow);
  let modelOutput = [modelNode, 0];
  let clipOutput = [clipNode, 0];

  for (const [index, lora] of loras.entries()) {
    const id = `lora-${index + 1}`;
    workflow[id] = {
      class_type: "LoraLoader",
      inputs: {
        model: modelOutput,
        clip: clipOutput,
        lora_name: lora.file ?? lora.id,
        strength_model: lora.weight,
        strength_clip: lora.weight,
      },
    };
    modelOutput = [id, 0];
    clipOutput = [id, 1];
  }

  for (const node of nodes) {
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (!Array.isArray(value) || value.length !== 2) {
        continue;
      }
      if (value[0] === modelNode && value[1] === 0) {
        node.inputs[input] = modelOutput;
      } else if (value[0] === clipNode && value[1] === clipOutputIndex) {
        node.inputs[input] = clipOutput;
      }
    }
  }
  return { model: modelOutput, clip: clipOutput };
}