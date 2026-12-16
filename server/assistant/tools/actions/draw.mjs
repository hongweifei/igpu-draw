// 绘图客户端动作：由前端在模型回复后按顺序执行。
// generate_image 触发实际生成；write_prompt 只把提示词与参数填入画布。

const DRAW_PROPERTIES = {
  negative_prompt: { type: "string", description: "英文负向提示词；省略时不改动当前负向词。" },
  use_images: { type: "boolean", description: "是否参考了本轮候选图片。" },
  reference_indices: {
    type: "array",
    items: { type: "integer", minimum: 0 },
    description: "需要加入参考图的本轮候选图片序号，从 0 开始。",
  },
  width: { type: "integer", description: "可选输出宽度。" },
  height: { type: "integer", description: "可选输出高度。" },
  count: { type: "integer", description: "可选生成张数。" },
};

export const drawTools = [
  {
    name: "generate_image",
    label: "生成图片",
    description: "使用当前画布设置立即开始生成图片。只在用户明确要求画图、生成、出图、重绘或渲染时调用。prompt 省略时沿用画布当前提示词；需要基于已有结果重绘或放大请用 use_result。生成类动作放在同一轮操作的最后。",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "英文图像提示词；省略时沿用画布当前提示词。" },
        ...DRAW_PROPERTIES,
      },
      additionalProperties: false,
    },
  },
  {
    name: "write_prompt",
    label: "填入提示词",
    description: "把提示词、负向词与参考图填入画布但不启动生成。用于用户只想准备提示词、调整描述、讨论构图或仍在头脑风暴的情况。",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "英文图像提示词，只包含提示词本身。" },
        ...DRAW_PROPERTIES,
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
];
