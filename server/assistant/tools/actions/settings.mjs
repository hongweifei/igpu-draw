// 模型与生成参数客户端动作。

const MAX_SEED = 2147483647;

export const settingsTools = [
  {
    name: "set_model",
    label: "切换模型",
    description: "切换工作台当前图像模型。仅当用户明确要求换成、使用某个模型或某类模型（如“换成 FLUX”“用放大模型”）时调用；preset_id 必须严格取自上下文 presets 中的 id，不要猜测。若用户描述模糊，先简洁确认。",
    parameters: {
      type: "object",
      properties: {
        preset_id: { type: "string", description: "上下文 presets 中列出的模型 id。" },
      },
      required: ["preset_id"],
      additionalProperties: false,
    },
  },
  {
    name: "set_parameters",
    label: "设置生成参数",
    description: "修改当前模型的生成参数（提示词、负向词、尺寸、步数、CFG、种子、张数、模式、采样器、调度器、重绘强度）。只传需要修改的字段；模型约束（固定尺寸、固定张数、官方尺寸、倍数、最小尺寸、固定步数、通道支持）由前端校验，失败会说明原因且不改动现有参数。",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "英文图像提示词。" },
        negative_prompt: { type: "string", description: "英文负向提示词；传空字符串可清空。" },
        width: { type: "integer", description: "输出宽度。" },
        height: { type: "integer", description: "输出高度。" },
        steps: { type: "integer", minimum: 1, maximum: 100, description: "采样步数。" },
        cfg: { type: "number", minimum: 0, maximum: 20, description: "CFG 引导强度。" },
        seed: { type: "integer", minimum: 0, maximum: MAX_SEED, description: "固定种子；传入后自动使用固定种子模式。" },
        seed_mode: { type: "string", enum: ["fixed", "random"], description: "种子模式：fixed 固定或 random 每次随机。" },
        count: { type: "integer", minimum: 1, maximum: 8, description: "生成张数。" },
        mode: { type: "string", enum: ["generations", "edits", "inpaint"], description: "模式：generations 文生图、edits 图生图、inpaint 局部重绘。" },
        sampler: { type: "string", description: "采样器名称，需在当前可选列表中。" },
        scheduler: { type: "string", description: "调度器名称，需在当前可选列表中。" },
        strength: { type: "number", minimum: 0.05, maximum: 1, description: "图生图/局部重绘强度。" },
      },
      minProperties: 1,
      additionalProperties: false,
    },
  },
];
