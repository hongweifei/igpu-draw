// 记住每个通道的 LoRA 强度；取消选择后再次加入仍使用上次配置。
import { clampLoraWeight, loraWeightKey } from "../core/lora-weight.js";
import { state } from "../core/store.js";

export function rememberLoraWeights(channel, loras) {

  if (typeof channel !== "string" || channel === "" || channel === "npu") {
    return;
  }
  for (const item of loras) {
    item.weight = clampLoraWeight(item.weight);
    state.loraWeights[loraWeightKey(channel, item.id)] = item.weight;
  }
}
