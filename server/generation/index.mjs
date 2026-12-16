// 生成请求的校验与派发。
//
// 校验一次完成：通道接不住参考图或蒙版时直接说明原因，不换通道。
// 通过校验的请求交给对应后端，由后端在作业上下文里报告进度。

import { channelLabel } from "../models/channels.mjs";
import { presetLoraLimit, requestRejection } from "../models/catalog.mjs";
import { byChannel } from "../backends/index.mjs";
import { nodeProvider } from "../nodes/providers.mjs";
import { activeJobView, startJob } from "./jobs.mjs";

const LORA_WEIGHT_MIN = -2;
const LORA_WEIGHT_MAX = 2;

export function validateLoras(preset, options) {
  if (options.loras !== undefined && !Array.isArray(options.loras)) {
    throw new Error("LoRA 参数格式不正确");
  }
  const loras = Array.isArray(options.loras) ? options.loras : [];
  const limit = presetLoraLimit(preset);
  if (loras.length > limit) {
    throw new Error(`${preset.label} 最多使用 ${limit} 个 LoRA，本次有 ${loras.length} 个`);
  }
  const seen = new Set();
  for (const lora of loras) {
    if (typeof lora !== "object" || lora === null || typeof lora.id !== "string" || lora.id === "") {
      throw new Error("LoRA 标识缺失");
    }
    if (seen.has(lora.id)) {
      throw new Error(`LoRA ${lora.id} 重复选择`);
    }
    seen.add(lora.id);
    if (lora.file !== undefined && (typeof lora.file !== "string" || lora.file === "")) {
      throw new Error(`LoRA ${lora.id} 的文件标识无效`);
    }
    if (typeof lora.weight !== "number" || !Number.isFinite(lora.weight) || lora.weight < LORA_WEIGHT_MIN || lora.weight > LORA_WEIGHT_MAX) {
      throw new Error(`LoRA ${lora.id} 的强度需要在 ${LORA_WEIGHT_MIN} 到 ${LORA_WEIGHT_MAX} 之间`);
    }
    if (preset.channel === "npu" && lora.weight !== 1) {
      throw new Error(`VigenFlow 通道不支持 LoRA 强度，${lora.id} 的强度需要是 1`);
    }
  }
}

export function submit(preset, options, { persist = true } = {}) {
  if (activeJobView() !== null) {
    throw new Error("已有作业正在运行，结束或停止后再生成");
  }
  const rejection = requestRejection(preset, options);
  if (rejection !== "") {
    throw new Error(`${preset.label} 走 ${channelLabel(preset.channel)} 时${rejection}`);
  }
  const allowedSteps = Array.isArray(preset.stepsOptions) ? preset.stepsOptions : undefined;
  if (allowedSteps !== undefined && !allowedSteps.includes(options.steps)) {
    throw new Error(`${preset.label} 只接受 ${allowedSteps.join(" 或 ")} 步，当前是 ${options.steps} 步`);
  }
  validateLoras(preset, options);

  const nodeId = preset.nodeId ?? "local";
  const provider = nodeProvider(nodeId);
  return startJob({
    kind: "generate",
    channel: preset.channel,
    preset,
    options,
    persist,
    nodeId,
    run: (context) => provider.generate(preset, options, context),
  });
}

// 单独装载模型的作业，供界面上的「装载」按钮使用。
export function submitLoad(preset, channel) {
  if ((preset.nodeId ?? "local") !== "local" || preset.nodeLocal === false) {
    throw new Error("远程节点模型无需装载");
  }
  if (preset.channel === "online") {
    throw new Error("在线模型无需装载");
  }
  if (preset.onDemand === true) {
    throw new Error("按需模型无需装载，生成时自动启动");
  }
  if (activeJobView() !== null) {
    throw new Error("已有作业正在运行，结束或停止后再装载模型");
  }
  if (preset.channel !== channel) {
    throw new Error(`${preset.label} 挂载在 ${channelLabel(preset.channel)} 通道上，不能用 ${channelLabel(channel)} 装载`);
  }
  const backend = byChannel(channel);
  return startJob({
    kind: "load",
    channel,
    preset,
    options: { steps: preset.steps },
    run: async (context) => {
      context.external("load", () => backend.stop());
      await backend.load(preset, context);
      if (context.cancelled) {
        throw new Error("作业已取消");
      }
      return { images: [] };
    },
  });
}