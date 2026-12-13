// LoRA 强度范围与键名。
//
// 前端控件、设置恢复与生成请求共用同一组范围，服务端校验按同一组边界执行。

export const LORA_WEIGHT_MIN = -2;
export const LORA_WEIGHT_MAX = 2;
export const LORA_WEIGHT_STEP = 0.05;

export function clampLoraWeight(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 1;
  }
  const stepped = Math.round(number / LORA_WEIGHT_STEP) * LORA_WEIGHT_STEP;
  return Math.min(LORA_WEIGHT_MAX, Math.max(LORA_WEIGHT_MIN, Number(stepped.toFixed(2))));
}

export function loraWeightKey(channel, id) {
  return `${channel}:${id}`;
}
