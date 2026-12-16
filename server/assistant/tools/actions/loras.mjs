// LoRA 管理客户端动作。

export const loraTools = [
  {
    name: "manage_loras",
    label: "管理 LoRA",
    description: "在当前模型通道支持的前提下启用、停用、调整强度或清空 LoRA。lora 填上下文 loras.available/selected 中的 id、名称或触发词；遇到同名歧义会报错，请使用完整 id。loraLimit 为 0 时当前模型不支持 LoRA。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["add", "remove", "set_weight", "clear"], description: "add 启用、remove 停用、set_weight 设强度、clear 清空。" },
        lora: { type: "string", description: "LoRA 的 id、名称或触发词；clear 时省略。" },
        weight: { type: "number", minimum: -2, maximum: 2, description: "LoRA 强度，范围 -2 到 2；set_weight 必填，add 可选。" },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
];
