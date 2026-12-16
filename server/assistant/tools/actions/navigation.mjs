// 界面导航客户端动作。

export const navigationTools = [
  {
    name: "navigate",
    label: "打开界面",
    description: "打开工作台界面：创作页、内容库（可按关键词、收藏、空间、类型、通道、分级、排序、日期筛选）、工作流页、结果查看器、模型站点、设置或助手设置。只在用户想查看/打开界面时调用，避免在用户只想聊天或准备提示词时跳转。私密空间需要用户先解锁 PIN。",
    parameters: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["create", "library", "workflows", "result", "model_site", "settings", "assistant_settings"], description: "打开目标。" },
        result_id: { type: "string", description: "target=result 时要查看的结果 id。" },
        image_index: { type: "integer", minimum: 0, description: "target=result 时的图片序号，默认 0。" },
        tab: { type: "string", enum: ["compose", "params", "loras"], description: "target=create 时可选面板页签。" },
        section: { type: "string", description: "target=settings 时的设置分类，例如 model、assistant、web、gateway、engine。" },
        filters: {
          type: "object",
          description: "target=library 时的筛选条件。",
          properties: {
            query: { type: "string", description: "搜索关键词。" },
            favorite_only: { type: "boolean", description: "只看收藏。" },
            scope: { type: "string", enum: ["public", "private"], description: "内容空间。" },
            media: { type: "string", enum: ["all", "image", "video"], description: "媒体类型。" },
            channel: { type: "string", description: "通道 id。" },
            content: { type: "string", enum: ["all", "sfw", "nsfw"], description: "内容分级。" },
            sort: { type: "string", enum: ["newest", "oldest", "duration", "resolution"], description: "排序方式。" },
            date_from: { type: "string", description: "起始日期，例如 2026-12-16。" },
            date_to: { type: "string", description: "结束日期，例如 2026-12-16。" },
          },
          additionalProperties: false,
        },
      },
      required: ["target"],
      additionalProperties: false,
    },
  },
];
