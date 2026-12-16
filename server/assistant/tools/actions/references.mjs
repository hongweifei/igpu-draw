// 参考图管理客户端动作。

export const referenceTools = [
  {
    name: "manage_references",
    label: "管理参考图",
    description: "管理图生图/编辑参考图：从本轮候选附件或已有生成结果添加、按序号移除、调整顺序或清空。第一张参考图是主图；添加参考图通常会自动切到图生图。result_refs 的 id 必须来自 library_search 的真实结果 id。",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["add", "remove", "move", "clear"], description: "add 添加、remove 移除、move 调整顺序、clear 清空。" },
        source: { type: "string", enum: ["candidates", "library"], description: "action=add 时必填：candidates 本轮候选附件，library 已有生成结果。" },
        candidate_indices: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          description: "source=candidates 时使用的本轮候选图片序号，从 0 开始。",
        },
        result_refs: {
          type: "array",
          description: "source=library 时使用的结果引用列表。",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "生成结果 id。" },
              index: { type: "integer", minimum: 0, description: "结果内的图片序号，默认 0。" },
            },
            required: ["id"],
            additionalProperties: false,
          },
        },
        indices: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          description: "action=remove 时要移除的参考图序号（从 0 开始）。",
        },
        from: { type: "integer", minimum: 0, description: "action=move 时参考图原序号。" },
        to: { type: "integer", minimum: 0, description: "action=move 时目标序号。" },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
];
