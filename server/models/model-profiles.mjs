// 模型接入配置：按模型文件匹配一组已验证的组件、工作流与默认参数。
//
// 新增加速模型系列时只需在此登记配置，不需要在接入表单或模型库中写特例。
// workflow 指向内置 API 工作流文件名；companions 指定需要下载的配套文件。

export const MODEL_LOADER_FIELDS = new Map([
  ["UNETLoader", "unet_name"],
  ["UnetLoaderGGUF", "unet_name"],
  ["NunchakuZImageDiTLoader", "model_name"],
  ["NunchakuQwenImageDiTLoader", "model_name"],
  ["NunchakuFluxDiTLoader", "model_path"],
]);

export const MODEL_PROFILES = [
  {
    id: "z-image-turbo-nunchaku",
    pattern: /^diffusion_models\/svdq-(?:fp4|int4)_r\d+-z-image-turbo\.safetensors$/i,
    guide: {
      title: "Nunchaku Z-Image Turbo 说明",
      detail: "已自动配置文生图、图生图与局部重绘的 Nunchaku 专用加载器工作流，并填入 Z-Image Turbo 的 CLIP、VAE 与步数、CFG。缺少组件时可以在下方直接加入下载任务。",
    },
    title: "Nunchaku Z-Image Turbo",
    workflow: "component-nunchaku-z-image-text-to-image.json",
    referenceWorkflow: "component-nunchaku-z-image-image-to-image.json",
    inpaintWorkflow: "component-nunchaku-z-image-inpaint.json",
    companions: [
      {
        role: "CLIP",
        relative: "text_encoders/qwen_3_4b.safetensors",
        name: "qwen_3_4b.safetensors",
        directory: "text_encoders",
        sourceId: "qwen-3-4b-text-encoder",
      },
      {
        role: "VAE",
        relative: "vae/ae.safetensors",
        name: "ae.safetensors",
        directory: "vae",
        sourceId: "z-image-vae",
      },
    ],
    defaults: {
      steps: 9,
      cfgScale: 1,
      width: 1024,
      height: 1024,
      sizeMultiple: 16,
      promptStyle: "natural",
      clipType: "lumina2",
      latentType: "EmptySD3LatentImage",
    },
  },
];
