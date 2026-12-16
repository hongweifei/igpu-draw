// 内容库结果操作客户端动作：更新标记、请求删除、使用已有结果。

export const libraryActionTools = [
  {
    name: "update_results",
    label: "更新内容库结果",
    description: "批量收藏/取消收藏结果，或移入/移出私密空间。result_ids 必须来自 library_search 返回的真实结果 id，且属于当前账号；执行后内容库会同步刷新。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["favorite", "unfavorite", "private", "public"], description: "favorite 收藏、unfavorite 取消收藏、private 移入私密空间、public 移出私密空间。" },
        result_ids: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 50,
          description: "要更新的结果 id 列表。",
        },
      },
      required: ["action", "result_ids"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_results",
    label: "删除结果",
    description: "请求删除内容库中的生成结果。前端不会立即删除，而是展示包含结果摘要的确认界面，只有用户明确确认后才会删除；回复时请提醒用户确认。仅当用户明确要求删除时调用。result_ids 必须来自 library_search。",
    parameters: {
      type: "object",
      properties: {
        result_ids: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 50,
          description: "要删除的结果 id 列表。",
        },
      },
      required: ["result_ids"],
      additionalProperties: false,
    },
  },
  {
    name: "use_result",
    label: "使用已有结果",
    description: "对已有生成结果执行操作：reference 作为参考图加入画布（进入图生图）；replay 把该结果的提示词与参数回填画布但不生成；regenerate 回填参数并重新生成（仅文生图结果可直接重绘）；upscale 用可用放大模型放大该结果图片。result_id 必须来自 library_search。",
    parameters: {
      type: "object",
      properties: {
        result_id: { type: "string", description: "生成结果 id。" },
        image_index: { type: "integer", minimum: 0, description: "结果内图片序号，默认 0。" },
        purpose: { type: "string", enum: ["reference", "replay", "regenerate", "upscale"], description: "使用目的。" },
        preset_id: { type: "string", description: "可选；purpose=upscale 时指定上下文 presets 中的放大模型 id。" },
      },
      required: ["result_id", "purpose"],
      additionalProperties: false,
    },
  },
];
