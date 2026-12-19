# iGPU Draw

[中文](#中文) | [English](#english)

本地优先的图像生成工作台。它把模型、LoRA、推理引擎、下载任务与生成结果放在同一个界面里，自动适配 AMD、NVIDIA、Intel 与 Apple 平台，直接使用本机的 ComfyUI、stable-diffusion.cpp、TheNoise、VigenFlow 与 Ryzen AI。

A local-first image generation workbench. It brings models, LoRAs, inference engines, downloads, and generated results into one interface, adapts to AMD, NVIDIA, Intel, and Apple hardware, and drives ComfyUI, stable-diffusion.cpp, TheNoise, VigenFlow, and Ryzen AI on the local machine.

## 界面 / Screenshots

<p align="center">
  <img src="docs/images/main.png" alt="iGPU Draw 主界面 / Main workspace" width="100%">
</p>
<p align="center"><sub>主界面 / Main workspace</sub></p>

<p align="center">
  <img src="docs/images/model-site.png" alt="Civitai 模型站点 / Civitai model site" width="47%">
  <img src="docs/images/lora-site.png" alt="LoRA 站点 / LoRA site" width="47%">
</p>

<p align="center"><sub>模型站点 / Model site · LoRA 站点 / LoRA site</sub></p>

---

## 中文

### 功能

- **多后端生成**：ComfyUI、stable-diffusion.cpp、TheNoise、VigenFlow 与 Ryzen AI 使用同一套请求、作业与结果模型；默认通道按硬件厂商与已安装引擎排序。
- **硬件适配**：ComfyUI 按实际 PyTorch 后端使用 NVIDIA CUDA、AMD ROCm、Intel XPU 或 Apple Metal；TheNoise 区分 NVIDIA CUDA 与 AMD ROCm；stable-diffusion.cpp 默认走 Vulkan，Linux 也可选 ROCm 或 CPU；VigenFlow 在 AMD NPU 上提供，Ryzen AI 仅限 Windows AMD NPU。
- **Intel OpenVINO**：OpenVINO GenAI 专用通道加载 OpenVINO IR 模型目录，使用 Intel GPU、NPU 或 CPU 推理。模型管理提供 Stable Diffusion 1.5、LCM Dreamshaper v7、SDXL Base 1.0、DreamShaper 8 Inpainting、Juggernaut XL v9 与 FLUX.1 schnell 的官方预转换模型，按 FP16、INT8 或 INT4 选择并直接下载；本地转换的目录放入 `models/openvino/` 后也会自动进入模型选择器。
- **模型与运行方式**：创作画布顶部只列出依赖就绪、当前可直接运行的方式；缺少权重或引擎的模型留在模型管理中处理。同一模型可以挂 TheNoise、ComfyUI、VigenFlow、Ryzen AI 等不同运行方式，并分别保存默认参数。
- **TheNoise 官方配方**：配方不随代码分发；模型管理里的「更新 TheNoise 配方」通过统一下载管理器从官方仓库同步最新清单到数据目录，并复用已安装的文本编码器、VAE 与同名主模型。首次使用 TheNoise 模型前同步一次。
- **工作区导航**：创作、内容库与工作流集中在顶栏，模型选择放在创作页内；模型与 LoRA、引擎、助手、联网搜索和下载统一收在顶栏的单一设置弹窗，分类切换不改变窗口尺寸。设置按「当前节点」「本机协调端」「账号与全局」分组，左侧节点选择器可切换当前计算节点，页面范围条说明当前配置写入节点、协调端还是账号。
- **内置模型**：FLUX.2 Klein 4B、FLUX.1 schnell、FLUX.3 Image Klein、Z-Image Turbo、Qwen Image 2.1 Turbo、Krea 2 Turbo、MOSS Image SFT 与 SeedVR2 3B 放大。其中 VigenFlow 与 Ryzen AI 条目是 AMD NPU 专用；其他平台通过 ComfyUI 检查点、自定义模型、TheNoise（NVIDIA / AMD）或 stable-diffusion.cpp（Vulkan）接入。安装了 Ryzen AI 后，模型选择器还会列出 SD 1.5、SD Turbo、SDXL、Playground 2.5、SSD-1B、DreamShaper XL、Segmind Vega、SD3.5 与 FLUX 系列官方 NPU 权重。
- **ComfyUI 模型库**：读取 ComfyUI Manager 自带的模型目录，并解析 ComfyUI 工作流模板声明的本地模型依赖；按类型、基础模型与安装状态浏览，直接下载到 ComfyUI 的模型搜索路径，显示安装状态、文件位置与下载任务。内置 Nunchaku 官方模型目录，覆盖 FLUX.1、Qwen-Image、Qwen-Image-Edit、Z-Image Turbo 等常用 SVDQuant 权重；RTX 50 系选择 FP4，其他 NVIDIA 与 AMD ROCm 选择 INT4，下载后进入 `diffusion_models`。工作流模板依赖会标注来源，MOSS、Z-Image、MiniMax 等模板需要的模型文件可以从这里安装；已安装文件可以直接删除。下载的组件文件可以直接在 ComfyUI Desktop 工作流中使用；需要在 iGPU Draw 创作画布中运行时，接入表单会按模板自动匹配同一套 CLIP 与 VAE，并读取模板中 KSampler 的步数、CFG 与 latent 尺寸作为高级参数默认值，只列出包含 UNet、CLIP、VAE 绑定的 API 工作流。
- **U-Net 检查点**：ComfyUI `checkpoints` 目录中的 SDXL、Pony、Illustrious、NoobAI 等检查点会自动发现并接入，使用通用文生图、图生图与局部重绘工作流；检查点默认参数按 SD1.5、SDXL、SD3 与 FLUX 自动调整。`extra_model_paths.yaml` 中的共享模型同样进入文件列表与自定义模型候选。组件式 UNet / CLIP / VAE 与 GGUF 文件可在「工作流」页使用对应模型模板，或通过「组合组件模型」选择兼容工作流后接入。
- **工作流与模型模板**：在「工作流」页面统一浏览模板库与工作流文件。模板覆盖 ComfyUI（通用检查点、Anima Base / Turbo、FLUX.1 检查点 / 组件 / Nunchaku、FLUX.2 Klein、Z-Image / Nunchaku Z-Image Turbo、Qwen-Image / Nunchaku Qwen-Image / Qwen-Image-Edit、MOSS Image、SD3 / SD3.5 与通用 UNet / CLIP / VAE 组件，含文生图、图生图与局部重绘）、VigenFlow、Ryzen AI、OpenVINO、TheNoise 配方、stable-diffusion.cpp 与在线模型预设；卡片显示通道、模型系列、支持模式、默认参数与就绪状态。点击「使用模板」会为内置预设带入模型、模式与推荐参数并切到创作页；ComfyUI 模板会打开预填模型文件、CLIP / VAE（含 FLUX.1 双文本编码器）、工作流与默认参数的自定义模型表单，缺少组件时可加入下载或从 ComfyUI 模型库补齐。模板可按通道、模型系列、模式与关键词筛选；内置工作流文件与导入的工作流按来源分组，默认显示，支持导入、查看详情、下载、复制、替换与删除，常见 KSampler、提示词、尺寸、模型加载、参考图与蒙版节点会自动绑定。也支持自定义采样器工作流（`SamplerCustomAdvanced`、`BasicGuider`、`CFGGuider`、`Flux2Scheduler`）与工作流模式：直接运行完整 API 工作流，保留工作流内的模型加载器，适合 Nunchaku 等使用专用加载节点的加速工作流。
- **ComfyUI 工作流模式**：在组合组件模型中选择「工作流 · 直接运行完整 API 工作流」，只指定 API 工作流及其可选的参考图、局部重绘工作流，不再绑定 UNet、CLIP、VAE 文件。ComfyUI 模型库的加速扩展卡片统一提供 Nunchaku 一键安装：NVIDIA 把 `ComfyUI-nunchaku` 安装到 ComfyUI 的 `custom_nodes` 并选择官方 wheel；AMD 把 `ComfyUI-nunchaku-rocm` 安装到 `custom_nodes` 并安装 `nunchaku-rocm`。运行时都安装到 ComfyUI 的 Python 环境，完成后重启 ComfyUI。安装需要管理员与网络；iGPU Draw 不内置 Nunchaku 运行时。NVIDIA 使用官方 Nunchaku CUDA 插件；AMD 使用社区 `ComfyUI-nunchaku-rocm` 与 `nunchaku-rocm`，要求 ComfyUI 已经运行在 ROCm PyTorch 环境。RTX 5090 需要 PyTorch ≥ 2.7、CUDA ≥ 12.8 和 FP4 模型；AMD 的 INT4 实际速度取决于 Radeon 架构、ROCm、Triton kernel 与模型。
- **工作流管理（创建、编辑、重命名、复制、校验与删除）**：「工作流」页的「我的工作流」支持从通用起步模板新建、粘贴 ComfyUI API 格式 JSON、导入、编辑、重命名、复制、复制并编辑、校验、下载、替换与删除。工作流文档保存 `metadata`（名称、说明、通道、模型系列、支持模式、标签）、`meta` 绑定与 `workflow` 节点图；旧文档按文件名和绑定自动补全元数据。编辑器默认提供面向普通用户的「简易设置」表单：新建时可选择模型类型/结构（通用检查点、FLUX.1 检查点、分离组件、SD3 / 16 通道组件、FLUX.2 组件）与生成模式（文生图 / 图生图 / 局部重绘），直接填写模型文件、默认生成参数、采样器 / 调度器、默认提示词并查看流程概览与校验提示；编辑时自动识别当前工作流中的可用字段，无需手写节点 ID。原始 ComfyUI API JSON 保留在默认折叠的「高级」区域，用于导入、粘贴、手动调整、自动推导绑定与校验分析。工作流文档保存 `metadata`（名称、说明、通道、模型系列、支持模式、标签）、`meta` 绑定与 `workflow` 节点图；旧文档按文件名和绑定自动补全元数据。内置工作流保持只读，编辑时会创建可保存的用户副本；模板卡片提供「复制并编辑」。自定义模型引用的工作流会在列表与详情中显示使用方（模板与自定义模型）；重命名工作流时会在同一事务内更新所有引用它的自定义模型，删除仍被模型使用的工作流会被拒绝并列出模型名称。编辑器可直接从模型编辑器内联打开，保存后返回模型表单并自动选中新工作流而不丢失已填内容。没有专属模板的模型可以使用通用检查点或通用 UNet / CLIP / VAE 组件模板、从通用脚手架创建自己的工作流，或直接打开自定义模型表单配置 stable-diffusion.cpp / TheNoise / VigenFlow 等通道。工作流属于当前计算节点并在该机器账号间共享，创建、修改、复制、导入与删除仅管理员可执行。
- **内置组件工作流**：内置工作流覆盖检查点与 FLUX.1 检查点的文生图、图生图与局部重绘，Anima Base / Turbo、Flux2 latent、SD3 latent、常规 latent、Qwen-Image、FLUX.1（双文本编码器）与 Nunchaku FLUX.1 / Qwen-Image / Z-Image 的组件工作流，以及组件图生图与局部重绘；CLIP 类型按模板自动填入。匹配到自带工作流模板时，优先使用该模板转换出的 API 图，保留模板的采样器、引导和专用节点。
- **VigenFlow 权重**：在引擎面板按模型准备权重；模型选择器、模型管理与生成按钮会显示权重是否就绪。
- **VigenFlow 实时预览与取消**：VigenFlow v0.2.2 及以上对支持预览的模型使用流式生成，创作画布显示中间帧与采样步数；取消优先调用 `/v1/cancel` 并保留已加载权重，旧版本或模型不支持预览时自动使用普通请求。
- **Ryzen AI NPU**：识别 AMD Ryzen AI Software 安装，按需启动官方 GenAI-SD 进程，调用 NPU 生成；模型页签列出官方权重、参数、缓存目录与占用空间，支持下载、取消、继续、校验、打开目录与删除，下载完成后进入模型选择器。支持文生图、FLUX.2 Klein 多图参考编辑与 Segmind Vega 图生图。
- **自定义模型**：接入检查点、UNet / CLIP / VAE 组合、stable-diffusion.cpp recipe 或 VigenFlow 模型，并归入同一模型系列。定义属于当前计算节点并在该机器的所有账号之间共享；切换节点时模型与工作流随节点变化，生成结果仍写入发起请求的账号。Nunchaku Z-Image Turbo 文件接入时会自动使用专用加载器工作流，预填 `qwen_3_4b`、`lumina2` 与 `ae`，缺少组件可以直接在表单中加入下载任务。
- **生成模式**：文生图、图生图、局部重绘；通道是否支持参考图与蒙版由服务端目录明确给出。参考图支持拖入、粘贴、从内容库直接选择、拖动排序、设为主图、匹配参考图尺寸；数量按当前模型限制，请求前按模型参考图预算与 2048 长边等比缩小。
- **采样器与调度器**：按当前模型与通道提供可调整项；ComfyUI 读取实际可用的采样器与调度器并写入 KSampler、KSamplerAdvanced 或 SamplerCustomAdvanced 工作流，stable-diffusion.cpp 读取引擎清单并在未运行期间使用内置清单，TheNoise 使用其可用采样器；Flux2Scheduler 等固定调度工作流禁用调度器选择。模型工作流默认值、个人模型设置与当前选择按顺序生效，网关图片与视频请求也接受 `sampler` 与 `scheduler`。
- **模型分辨率**：每个运行方式声明默认宽高、尺寸倍数、最小尺寸、推荐上限与官方尺寸清单；快捷尺寸按当前模型生成，手动宽高按倍数与官方清单校验。
- **图片数量**：每次生成张数按模型能力限制；VigenFlow、TheNoise、在线模型与放大模型固定一张，其余通道可设 1 到 8 张，前后端都会校验。
- **实时预览**：支持预览帧的通道会在生成过程中推送首帧与后续进度。
- **LoRA 管理**：支持通过浏览器上传或本机路径导入 safetensors 文件，导入后进入本地清单；本地 LoRA 清单、触发词、详情、按通道筛选、VigenFlow 清单注册；每个已选 LoRA 可单独设置 −2.00 到 2.00 的强度，支持滑杆与精确数值输入，强度按通道记住并在复用参数时恢复。切换模型或通道时按当前模型清单核对已选 LoRA，不支持的条目自动移除并提示，核对完成前保持生成按钮禁用；同一 LoRA 文件在本地通道之间切换时按文件路径沿用。VigenFlow 的强度由服务端清单决定，工作台不发送强度。
- **模型与 LoRA 站点**：搜索 Civitai、查看详情、选择版本与文件，下载进入统一下载管理器；完成的模型可以直接接入为运行方式。
- **模型接入**：下载、浏览器上传与本地导入完成后，可以从模型站点、模型文件或下载管理器直接接入为运行方式；ComfyUI 检查点一键接入，其他文件打开预填路径的接入表单。
- **模型管理**：模型页签分为模型库、ComfyUI 模型、模型文件与导入安装四个分区；模型库按全部、本地、各推理引擎与自定义筛选，同一系列的运行方式放在一起，权重下载与本地文件管理各自独立。模型与 LoRA 文件由统一资源索引扫描并保存在 SQLite，模型文件按类别分组并提供分类筛选，列表支持服务端搜索与分页，适合大量文件。
- **账号与权限**：使用密码登录，每个账号拥有独立的内容范围。内容库、在线模型配置与界面设置按账号隔离；模型权重、自定义模型、工作流、推理引擎与下载管理器属于机器并共享。首次启动时设置的首个账号自动成为管理员；管理员可以创建账号、调整角色、停用账号、重置密码与删除账号，新注册账号默认为成员。引擎安装、模型下载、模型文件删除、下载管理器、模型装载与卸载只允许管理员执行；成员可以导入本地模型与 LoRA 文件并接入使用，也可以在模型站点、LoRA 站点与 ComfyUI 模型库提交下载申请，由管理员审批后进入下载队列。成员使用已就绪的模型生成并管理自己的内容；相同的待审批申请只保留一条，后提交者会收到已有申请的提示。自助注册可以在设置中心的「本机运行设置」中开启或关闭。 节点访问按账号单独授权，管理员默认可以访问全部节点；成员只能在被授权的节点之间切换。
- **MCP 服务**：在 `/mcp` 提供 MCP Streamable HTTP 服务，使用网关令牌认证；提供模型查询、文本对话、图片生成、图片编辑、视频生成、结果查询与本地 LoRA 查询工具。也可以通过 `node server/mcp/stdio.mjs` 把标准输入输出桥接到本机 MCP 端点。
- **在线模型**：在一个配置里维护多个供应商与模型，为每个模型声明文本、图片、视频的输入与输出能力，并设置图片生成的参考图上限；OpenAI 兼容的图片编辑按 `image[]` 发送多张参考图，Gemini 按多个内联图片发送。供应商可选择 OpenAI 兼容、Anthropic Messages 或 Google Gemini 协议，文本模型可以设置思考强度、思考参数（OpenAI `reasoning_effort` 或 OpenRouter `reasoning`）与上下文窗口；响应中的 `reasoning_content`、`reasoning`、`thinking` 等内容会单独显示。配置按账号保存。在线图片与视频模型会进入模型选择器，与其他模型共用创作、作业、结果与内容库结构。
- **网关**：对外提供 OpenAI 兼容接口（`/v1/models`、`/v1/chat/completions`、`/v1/images/generations`、`/v1/images/edits` 与 `/v1/videos/generations`）。路由自动来自当前账号的在线模型配置与各已授权计算节点上可直接运行的共享模型预设，不需要手动维护；节点与共享自定义模型统一使用 `node/<节点 id>/<通道>/<模型名称>` 路由，`/v1/models` 只列出当前账号有权限的节点与在线模型自动路由，`model` 使用自动标识，省略时图片优先当前节点上匹配的路由，其次本机与其他已授权节点，文本优先在线模型。节点模型上的图片生成支持 `loras` 数组（文件、强度、触发词；额外 LoRA 目录的文件标识带 `@<序号>/` 前缀），在线模型不接受 LoRA。网关始终启用；令牌按账号创建、查看、重新生成、撤销并显示最近使用时间，完整 Bearer 令牌保存在本机数据库中，可以随时查看和复制。设置页同时按路由显示请求量、成功率、平均耗时、令牌用量、媒体用量与最近使用时间，并提供每条路由的启用开关；关闭的路由不出现在 `/v1/models`，也不参与请求解析与自动回退。管理员可以设置全局开放范围，账号可以再单独关闭自己的路由；只有全局与个人开关都开启时路由才生效。
- **计算节点**：本机与远程设备都作为计算节点。设置中心的「节点管理」固定列出本机节点，始终可用且不可编辑或删除；管理员可以为其他运行 iGPU Draw 的设备添加远程节点。远程节点支持直连与反向连接：直连由协调端访问节点的服务地址；反向连接由私有网络内的节点主动连接协调端，无需开放入站端口，也不需要设置 `HOST=0.0.0.0`。当前节点上可直接运行或可经节点链路转发运行的模型会按底层推理引擎通道进入模型选择器，远程模型按需执行；节点访问按账号授权，管理员默认访问全部节点。生成、LoRA 与网关分发都按节点身份路由，进度、实时预览与取消照常可用，结果保存在协调端账号下。本地节点在协调端进程内执行，直连节点通过节点 HTTP 接口执行，反向连接节点通过协调端链接端点通信；节点管理仅限管理员，成员使用共享的节点模型。
- **节点级转发**：在节点 A 的「设置 → 节点管理」中配置下游节点 B，协调端只需添加 A；当 A 的当前节点为本机时，A 会同时暴露自身与下游可运行模型，生成、进度与预览、取消、LoRA 查询与网关路由经 A 转发到下游节点；当 A 的当前节点切换为 B 时，经 A 的节点信息、管理代理、上传、指标与生成/LoRA 操作完整转发到 B，使 A 表现得像 B。转发深度上限 3，结果保存在协调端账号下并归属当前节点 A；B 需要有自己的可运行引擎、权重与 LoRA 文件，B 离线或停用时其模型从 A 的转发列表消失。
- **当前计算节点**：顶栏切换器和设置中心的节点选择器按账号选择本机或已启用的远程节点，成员与管理员均可切换；模型选择器、生成与 LoRA 文件、模型文件与导入、模型目录、引擎与下载队列跟随当前节点；切换节点的同时会切换该机器共享的模型与工作流；内容库结果、在线模型、AI 助手、网关与账号设置属于协调端账号，结果按实际执行节点记录。本机运行设置、节点管理、下载申请、成员与权限、在线模型配置、AI 助手、联网搜索与网关保持协调端级别；设置范围条会明确当前页面属于哪一级。
- **下载管理器**：网络、进程与浏览器导入统一记录，支持暂停、继续、取消、重试、清理与打开所在目录。Hugging Face 模型会按本机运行设置中配置的端点、镜像与官方地址并发测速，按实际下载速度选择镜像并自动回退；GitHub 的发行包、模型、扩展归档、Nunchaku 插件与 wheel 也会按本机运行设置中配置的镜像前缀并发测速，选择最快地址并在失败时自动回退官方地址，测速结果在短时间内复用；受限模型需要先在模型页面接受许可，并在本机运行设置中填写有下载权限的 Hugging Face 令牌，令牌只发送到官方端点或管理员配置的端点，不发送到公共镜像。OpenVINO 权重下载使用同一套测速，转换使用配置的 Hugging Face 端点。
- **AI 帮画**：以多模态对话理解创作意图并流式回复；助手模型与图像模型都在助手设置中手动选择，图像模型不会被助手自动更换，助手提示词也不携带图像模型信息。提示词格式支持自动、自然语言与标签式；默认使用自动，自动模式不注入格式提示，由助手自行判断。图像模型默认使用当前模型。输入区把图像模型、格式、附件与发送按钮整合在同一条无底色对话框内；图像模型按通道分组选择。助手按所选模型的输入能力发送文本、图片或视频，图片附件可以直接从内容库选择。模型返回思考内容时，对话中会显示可折叠的思考过程，最终回复与工具调用保持独立。助手可以调用 `read` 读取本机任意可访问的文件、目录、图片与二进制元数据，无需配置目录；相对路径按项目根目录解析，绝对路径与 `~` 路径均可读取，读取结果不包含二进制内容。助手也可以调用 `web_search` 搜索公开网页、调用 `fetch_url` 读取网页正文，并在对话中列出引用来源；联网与本地文件读取能力可在助手设置中关闭。默认使用 Firecrawl 与 Keenable 的免密钥额度，失败时自动回退到本机网页读取；助手设置中的「配置搜索服务」可以启用或停用 Firecrawl、Keenable、Tavily、Exa、SearXNG，填写接口地址与 API Key。对话按账号保存在浏览器本地，刷新后恢复；上下文按模型窗口预算，优先保留最近消息，超出时省略较早内容并在界面显示用量。需要创作时，助手通过原生工具把英文提示词、负向词、图像参数与参考图填入画布，并决定立即绘图还是只准备提示词。附件被接口拒绝时自动改用纯文本。
- **创作画布**：创作页直接显示最近结果，支持缩放、拖动、图片切换与详情侧栏；生成进度与实时预览叠加在画布内，集成图生图、局部重绘、复用参数、收藏与下载。当前模型不支持的能力会禁用并说明原因。
- **内容库**：持久化图片与视频结果，按账号与年/月/日分层存放，跨节点共享同一账号的内容库；支持提示词、模型与通道搜索，按时间、耗时或尺寸排序，按媒体类型与通道筛选；显示总数与分页，并支持批量收藏、移入或移出私密空间与删除。详情查看、NSFW 标记与创作画布共用同一套媒体舞台。结果详情按实际发生顺序显示阶段时间线与各阶段耗时，重复进入的加载、采样、解码等阶段会分别保留。远程节点执行产生的 ComfyUI 输出、参考图上传与历史记录在结果取回后清理，不写入节点的内容库。下载结果媒体与工作流时使用附件响应头保存文件名；移动端微信打开页面时，图片提供长按保存浮层，视频与工作流提供在浏览器打开指引和下载链接复制。
- **引擎管理**：引擎安装、路径解析、版本识别、最新版本检查、自动更新、状态探测、模型装载与卸载、VigenFlow 权重准备。ComfyUI 的版本显示为本机版本，更新由 ComfyUI Desktop 管理；Ryzen AI 识别 AMD 官方安装并按需运行。
- **资源监控**：统一内存、专用显存、共享显存与处理器占用。
- **ComfyUI 加速扩展**：模型管理中的 ComfyUI 分区集中展示 Nunchaku、TensorRT、ROCm Ninodes、xDiT for ComfyUI、MIGraphX 与 SageAttention。可安装扩展从 GitHub 按分支下载 tar.gz 归档到 ComfyUI 的 `custom_nodes`，用 ComfyUI 的 Python 安装 `requirements.txt`，仅在 ComfyUI 原本运行中时才停止并重新启动，仅管理员可以操作。Nunchaku 按 CUDA/ROCm 后端安装对应插件与 wheel，并在模型库内置官方量化模型与 Z-Image Turbo 自动接入；TensorRT 仅支持 CUDA（Windows/Linux），可从已安装检查点一键构建引擎并创建加速模型；ROCm Ninodes 支持 ROCm（Windows/Linux），可从检查点一键创建加速模型，VAE 解码使用 ROCm 优化节点，开启实时预览时采样阶段保留标准 KSampler 以逐帧输出预览，关闭实时预览时采样使用 ROCm KSampler；xDiT for ComfyUI 面向多 GPU，仅支持 Linux 上的 CUDA/ROCm，模型通过 Hugging Face 仓库 ID 在 xDiT 工作流中加载；MIGraphX 仅支持 ROCm Linux，需要先手动安装系统 `migraphx`（例如 `sudo apt install migraphx`），可从兼容检查点一键创建加速模型，启动 ComfyUI 时会自动注入 `/opt/rocm/lib` 与 `MIGRAPHX_MLIR_USE_SPECIFIC_OPS=attention`；SageAttention 复用 ComfyUI 内置 `comfy_kitchen` 与 `--use-ck-attention`，可在扩展卡片中一键启用或停用，不需要安装独立 wheel。

### 架构

```mermaid
flowchart LR
  UI["Browser UI<br/>public/scripts"] --> API["HTTP API<br/>server/api"]
  API --> CORE["Core<br/>server/core"]
  API --> MODELS["Models<br/>server/models"]
  API --> WORKFLOWS["Workflows<br/>server/workflows"]
  API --> GENERATION["Generation<br/>server/generation"]
  API --> DOWNLOADS["Downloads<br/>server/downloads"]
  API --> ENGINES["Engines<br/>server/engines"]
  API --> LORAS["LoRAs<br/>server/loras"]
  API --> RESULTS["Results<br/>server/results"]
  API --> ASSISTANT["Assistant<br/>server/assistant"]
  API --> NODES["Nodes<br/>server/nodes"]
  GENERATION --> NODES
  NODES --> LOCALNODE["Local node<br/>in-process"]
  NODES --> DIRECTNODE["Direct node<br/>HTTP"]
  NODES --> LINKNODE["Reverse node<br/>link transport"]
  LINKNODE --> PEER["Remote iGPU Draw<br/>outbound link client"]
  API --> DB["SQLite<br/>server/core/database"]
  GENERATION --> BACKENDS["Backends<br/>server/backends"]
  BACKENDS --> SD["stable-diffusion.cpp"]
  BACKENDS --> TN["TheNoise"]
  BACKENDS --> CF["ComfyUI"]
  BACKENDS --> VF["VigenFlow"]
  BACKENDS --> RA["Ryzen AI / GenAI-SD"]
  GENERATION --> RESULTS
```

服务端只监听 `127.0.0.1`，通过原生 Node.js HTTP 服务提供 API 与静态文件。每个推理后端在自己的模块里维护进程、协议与模型状态；生成请求由 `server/generation/index.mjs` 校验后交给 `server/generation/jobs.mjs`，作业状态由界面轮询。

服务端按核心、接口、后端、引擎、模型、生成、网关、工作流、LoRA、结果、下载、助手与计算节点分层；计算节点层维护协调端节点注册表与节点提供方：本机节点在进程内执行，直连节点通过节点 HTTP 接口执行，反向连接节点由远程客户端主动连接协调端的链接端点。浏览器端按核心、生成、模型、站点、结果、下载、引擎、LoRA、助手、网关、计算节点与主视图分层。

模型是用户选择的单位，运行方式是模型下的一种配置。模型由 `modelId` 与模型系列标识，运行方式保留推理通道、工作流、权重依赖与默认参数。界面按模型分组展示运行方式；生成、装载与卸载始终作用于具体的运行方式。

### 运行环境

- Windows 10 / 11 x64 为完整支持平台。
- Linux 支持 Node.js 服务、浏览器界面、ComfyUI、OpenVINO GenAI、stable-diffusion.cpp（Vulkan / ROCm / CPU）、TheNoise（CUDA / ROCm）与 VigenFlow（Ubuntu XDNA2 NPU）。
- macOS 支持 Node.js 服务、浏览器界面与 ComfyUI；OpenVINO 与 Linux 专用引擎不提供 macOS 运行时。
- Ryzen AI 仅支持 Windows 官方安装。
- Node.js 24 或更新版本。
- 至少一个可用的推理后端及其运行时。
- 不需要 `npm install`，项目没有第三方 Node.js 依赖。

ComfyUI 可以独立安装；Windows 上工作台会从 ComfyUI Desktop 的常见位置发现它，Linux 与 macOS 可以在引擎面板中指定安装目录，或放在 `~/ComfyUI`、`~/Documents/ComfyUI`。OpenVINO GenAI 在引擎面板内创建 Python venv 并安装；stable-diffusion.cpp、TheNoise 与 VigenFlow 可以在界面内安装或指定已有运行时。Windows 使用官方 Windows 包，Linux 使用官方 Linux / Ubuntu 包（VigenFlow 仅 Ubuntu XDNA2 NPU）。stable-diffusion.cpp 按需启动，不再随工作台启动。

Ryzen AI 仅支持 Windows：使用 AMD 官方安装的 GenAI-SD 与 `ryzen-ai-<版本>` Python 环境，工作台自动识别 `C:\Program Files\RyzenAI` 下的版本目录；其他平台会在模型页签标记为当前平台不可用。生成时启动一次性进程，结束后释放 NPU 内存；官方权重缓存在 `data/ryzenai-models`，可在本机运行设置中修改 Ryzen AI 模型目录。

### 快速开始

```cmd
cd igpu-draw
start.cmd
```

也可以直接启动：

```cmd
node server\index.mjs
```

Linux / macOS：

```bash
chmod +x start.sh
./start.sh
```

`start.sh` 与 `node server/index.mjs` 使用相同的源码默认目录：模型目录为仓库同级的 `models`，引擎与数据目录为项目内的 `engines`、`data`。分发包的启动脚本则默认使用包内的 `models`、`engines`、`data`。模型与 LoRA 目录在「设置 → 模型目录」中配置，引擎根目录与其他运行参数在「设置 → 本机运行设置」中配置；只有监听地址、端口与数据目录仍由启动配置 `HOST`、`PORT`、`IGPU_DRAW_DATA` 决定。

然后访问 <http://127.0.0.1:8765>。

无图形界面的 Linux 服务器不需要桌面环境：工作台与 ComfyUI 都以 HTTP 服务运行，只需在另一台电脑上访问。推荐用 SSH 隧道：

```bash
ssh -L 8765:127.0.0.1:8765 -L 8188:127.0.0.1:8188 <用户>@<服务器>
```

随后在本机浏览器打开 <http://127.0.0.1:8765>。需要直接走局域网时设置 `HOST=0.0.0.0`，并自行配置防火墙与访问控制；无 TLS 时优先使用 SSH 隧道或 Tailscale。启动脚本在无 `DISPLAY`/`WAYLAND_DISPLAY` 时不会尝试打开浏览器；`IGPU_DRAW_OPEN_BROWSER=0` 可显式关闭，`1` 可强制尝试。无桌面环境下“打开目录”等系统文件管理器操作会失败并显示路径，浏览器上传、服务端本机路径导入和网络下载不受影响。

### 计算节点

本机节点内置于协调端，无需配置。远程节点支持两种连接方式：

- **直连**：协调端能够访问远程节点的服务地址。适合局域网或已通过端口映射、SSH 隧道暴露服务的设备。
- **反向连接**：远程设备主动连接协调端，适合位于 NAT、私有网络或防火墙后、无法接受入站连接的设备；远程设备不需要开放入站端口，也不需要设置 `HOST=0.0.0.0`。

添加直连节点：

1. 在远程设备上运行 iGPU Draw，并让它监听协调端可访问的地址；需要时设置 `HOST=0.0.0.0` 并限制防火墙访问，或从协调端建立 SSH 隧道。
2. 在远程设备的「设置 → 节点管理」中复制「本机节点服务令牌」。
3. 在协调端的「设置 → 节点管理」中选择「直连」，填写名称、服务地址（例如 `http://127.0.0.1:8766`）与节点服务令牌，先「测试连接」，再「保存节点」并保持启用。节点服务令牌只用于协调端访问节点的 `/api/node/*` 接口，不是网关令牌，也不能用于 `/v1` 接口；它可以在远程节点管理页随时查看和轮换。

添加反向连接节点：

1. 在协调端的「设置 → 节点管理」中选择「反向连接」，填写名称并保存。保存后界面会生成并显示协调端地址与连接令牌。
2. 在远程设备打开 iGPU Draw 网页，登录管理员账号，进入「设置 → 本机运行设置 → 本机反向连接」，填写协调端地址与连接令牌并保存；保存后本机反向连接客户端立即按新配置连接协调端。
3. 远程设备会主动连接协调端，协调端无需访问远程设备的任何端口；但协调端默认只监听 `127.0.0.1`，反向连接时必须监听远程设备可访问的地址（例如 `HOST=0.0.0.0` 并通过防火墙限制来源），或放在可访问的反向代理、Tailscale/ZeroTier 地址之后。远程设备把地址写成 `127.0.0.1` 只适用于协调端与远程设备通过本机隧道共享同一地址的情况。如果协调端也位于 NAT 或私有网络、远程设备无法访问，反向连接本身不够，需要把协调端放在公网、VPS、Tailscale/ZeroTier 可达地址，或使用其他中继。
4. 连接令牌可随时在节点卡片「连接配置」查看和复制，编辑节点时也可查看；「连接配置」中的协调端地址可以修改为远程设备可访问的地址。如果令牌泄露或需要重新配对，在节点卡片上选择「重新生成连接令牌」；旧令牌会立即失效，远程设备需要在「本机运行设置 → 本机反向连接」中填写新的连接令牌。

刷新后，当前节点上可直接运行或可转发的模型会出现在模型选择器中，保留底层推理引擎通道，并在名称中区分来源节点。

远程节点配置与最近一次读取的节点目录缓存保存在协调端的机器级 SQLite 数据库中；管理员节点管理接口会返回已保存的节点服务令牌与反向连接令牌，可在节点卡片复制，在编辑表单中查看。节点服务令牌与反向连接令牌分别用于两种节点传输，轮换后旧令牌立即失效。节点执行账号固定为节点上首个启用的管理员：它提供节点级执行上下文；模型、工作流与运行配置按机器共享，生成结果与网关用量仍属于协调端请求账号，节点不保存账号结果。请通过 HTTPS、SSH 隧道或受信任的局域网保护协调端与远程设备之间的连接。

### 当前计算节点

顶栏的计算节点切换器列出本机节点和已授权的远程节点，当前选择按账号保存；管理员始终可以访问全部启用节点，成员只能访问被明确授权的节点。切换后，模型选择器、生成、自定义模型、工作流、LoRA 文件、模型文件与导入、引擎、目录与下载管理改为读取或操作当前节点对应的共享机器资源；内容库结果、在线模型、网关与账号设置属于协调端账号，不随节点改变；当前节点还可暴露其可转发的下游节点模型（见下方「节点级转发」）；当前节点为远程节点时，浏览器上传模型文件与导入 LoRA 会转发到该节点处理；有作业正在运行时切换会被阻止并提示先结束作业。节点管理页的「成员授权」可以逐节点设置成员访问权限。

结果始终保存在协调端账号下，并记录生成时实际执行的节点；内容库默认显示账号的全部结果，切换节点不会改变内容列表。节点离线时，界面会显示缓存的节点目录与数据，但该节点的模型不可用，直到节点恢复在线。

节点管理、在线模型配置、AI 助手与网关保持协调端级别。网关只暴露当前账号已授权的节点路由与在线模型；省略 `model` 时优先使用当前节点上匹配输出类型的路由，显式 `model` 可以选择其他已授权节点。在线模型和 AI 助手仍是账号在协调端上的配置，不随当前节点切换，也不经当前节点代理。

### 节点级转发

节点 A 在自己的「设置 → 节点管理」中配置下游节点 B（直连或反向连接），协调端只需添加 A。当 A 的当前节点为本机时，A 的节点信息同时列出其自身可运行模型与下游节点的可运行模型；节点信息中的 `forwardDepth` 以 A 为基准（0 为 A 本地，1 为经 A 转发的 B，2 为经 A→B 的 C），最大转发深度为 3，遇到循环或互指节点时会在深度上限内停止。协调端目录会为远程节点再包装一层，因此远程节点自身模型在目录中的 `forwardDepth` 为 1、多跳模型为 2 及以上；模型选择器只为多跳模型标注「转发」，节点设置中的模型列表则按该节点信息标注转发模型。远程模型仍按底层推理引擎通道显示，并在名称中标注来源节点。

通过 A 使用下游模型时，生成作业、进度与实时预览、取消以及 LoRA 查询会沿 A 的节点链路转发到实际执行的节点；结果保存在协调端账号下，归属当前节点 A，并保留底层通道。网关经 A 暴露的路由同样会转发到下游节点。

下游节点 B 需要准备自己的推理引擎、模型权重与 LoRA 文件。当 A 的当前节点仍为本机时，A 的模型、引擎、目录与代理管理作用于 A，节点信息除 A 本地模型外还会列出可转发的下游模型；当 A 的当前节点切换为 B 时，节点接口与代理操作会跟随 B，具体见下方「全部操作转发」。B 离线或被停用时，B 的模型会从 A 的转发列表中消失，A 本地模型不受影响；若 A 当前节点正是 B，则 A 不暴露可运行模型，相关操作会明确失败。

#### 全部操作转发

要让协调端 C 通过 A 完整使用 B，使 A 对节点接口透明地表现得像 B：

1. 在 A 的「设置 → 节点管理」中把 B 配置为远程节点（直连或反向连接）。
2. 在 A 的节点管理页查看「节点固定执行账号」，用该账号登录 A，并在顶栏切换器中选择 B。该账号默认是 A 上首个启用的管理员；直连与反向连接使用同一个固定执行账号。
3. 协调端 C 只需添加 A，不需要添加 B；将 C 的当前节点选择为 A 并通过 A 使用模型。

当 A 的当前节点为 B 时，A 的 `/api/node/info` 暴露 B 的可运行模型、硬件与后端信息；经 A 的白名单操作——模型文件与导入/上传、引擎、目录、下载、工作流、LoRA 文件管理、状态、卸载、指标、生成作业与进度/预览/取消以及 LoRA 清单——都会转发到 B。协调端的结果仍保存在 C 的账号下，标记 `nodeId` 为 A 并保留底层通道；经 A 暴露的网关路由同样转发到 B。A 的 CPU/GPU 指标在 A 当前节点为 B 时反映 B。

转发深度上限为 3，遇到 A↔B 循环会在深度上限内以深度错误或有限结果结束，不会挂起。B 离线或被停用时，A 当前节点为 B 时不会暴露可运行模型，相关操作会明确失败。节点管理、协调端的在线模型配置、AI 助手与网关全局配置仍保持协调端级别；节点授权与网关路由都按协调端账号生效。

### 无 GUI 安装 ComfyUI

使用官方 [ComfyCLI](https://github.com/Comfy-Org/comfy-cli)，并通过 `uv tool` 隔离安装：

```bash
uv tool install comfy-cli
```

Windows PowerShell、macOS 与 Linux 使用同一条命令；确保 `uv` 与 ComfyCLI 的 bin 目录在 `PATH` 中。安装 ComfyUI 时按硬件选择参数：

```bash
# NVIDIA；RTX 50 系建议 CUDA 13.0
comfy --skip-prompt install --nvidia --cuda-version 13.0 --fast-deps

# AMD Linux
comfy --skip-prompt install --amd --fast-deps

# Apple Silicon
comfy --skip-prompt install --m-series --fast-deps

# CPU
comfy --skip-prompt install --cpu --fast-deps
```

默认安装到 `~/comfy/ComfyUI`（Windows 为 `%USERPROFILE%\comfy\ComfyUI`），工作台会自动发现这个路径，也会读取 ComfyCLI 配置中的最近工作区；也可以在引擎面板中指定其他位置。后台启动与状态检查：

```bash
comfy launch --background --listen 127.0.0.1 --port 8188
comfy system-stats
comfy logs
comfy stop
```

ComfyCLI 会创建 ComfyUI 目录内的 `.venv`，工作台启动 ComfyUI 时会直接使用。ComfyCLI 当前提供 NVIDIA、AMD、Apple Silicon 与 CPU 安装参数；Intel XPU 仍需按 ComfyUI 官方的 XPU PyTorch 方式准备。

### 分发构建

```bash
npm run build:portable   # 当前系统的便携包，附带 Node.js
npm run build:slim       # 当前系统的精简包，要求 Node.js 24+
node tools/build-dist.mjs --target linux --slim
node tools/build-dist.mjs --target darwin --slim
```

Windows 输出 ZIP，Linux 与 macOS 输出 `.tar.gz`，同时给出 SHA-256。目标系统默认是当前系统；跨平台构建使用 `--target`，并且必须加 `--slim`。便携包的启动脚本使用包内 `node` 或 `node.exe`，模型和引擎通过包内 `models/`、`engines/` 目录管理，可在设置中心配置其他位置。模型权重、引擎运行时、配置、结果和下载缓存不会打进分发包。Linux 分发包含工作台代码、浏览器界面与上述引擎的接入，引擎运行时仍需按需从官方发行版安装。

Linux 与 macOS 的包解压后执行 `chmod +x start.sh && ./start.sh`。

详细方案与安装器、单文件、自动更新的取舍见 [docs/distribution.md](docs/distribution.md)。

首次使用时：

1. 打开「模型」页签，导入本地模型或从模型站点下载。
2. 确认模型根目录与类别；默认工作台模型目录是仓库同级的 `models`。
3. 打开「引擎」面板，确认目标后端已安装并可用。
4. 在顶部选择一个模型，填写提示词，开始生成。模型会在需要时自动装载。
5. 在结果区使用「全部 / SFW / NSFW」筛选，或进入私密空间。

### 模型目录

默认工作台模型目录是仓库根目录同级的 `models`（仓库内写作 `../models`，Windows 上等价于 `..\models`）。Linux 与 macOS 的完整路径示例是 `/home/<用户>/models` 或 `/Users/<用户>/models`。

源码启动（`./start.sh` 或 `node server/index.mjs`）默认使用仓库同级的 `models`；分发包默认使用包内的 `models`。管理员可以在设置中心的「模型目录」中直接添加、移除和排序模型与 LoRA 目录；第一项是主目录，模型下载与安装写入这里；其余目录只参与扫描，同名文件按目录顺序取第一项。保存后立即生效并刷新资源索引，恢复默认会回到内置路径。引擎与数据目录默认分别是项目（或分发包）内的 `engines`、`data`：引擎根目录在「设置 → 本机运行设置」中配置，数据目录由启动配置 `IGPU_DRAW_DATA` 决定。目录约定：

```text
models/
├─ checkpoints/
├─ diffusion_models/
├─ text_encoders/
├─ vae/
├─ upscale_models/
├─ controlnet/
├─ openvino/               # OpenVINO IR models
└─ loras/
```

所有工作台模型目录使用相同的分类结构，可以直接指向已有的 SD WebUI 模型目录。stable-diffusion.cpp 会为每个目录传递 `--model-dir`，TheNoise 按相对路径解析到实际目录。ComfyUI 使用自己的 `models` 目录；工作台会按平台发现 ComfyUI 安装，也会读取 `extra_model_paths.yaml` 中的额外路径。`base_path` 与各分类路径都支持 `~/` 家目录写法和相对 ComfyUI 安装目录的路径；符号链接目录会被跟随，隐藏目录（`.` 开头）不进入模型清单。模型站点下载时可以选择工作台目录或 ComfyUI 目录。

模型页签的「打开目录」与下载管理器的「打开目录」使用系统命令：Windows 调用 `explorer.exe`，macOS 调用 `open`，Linux 调用 `xdg-open`。命令缺失或启动失败时界面会显示错误与目标路径，不会中断服务；Linux 上需要安装提供 `xdg-open` 的 `xdg-utils`。

LoRA 目录默认来自每个模型目录下的 `loras/`（默认 `../models/loras`）；管理员可以在设置中心的「模型目录」中单独添加、移除和排序多个 LoRA 目录。第一项用于本机导入与 Civitai 下载，其余目录参与扫描与运行；文件标识在额外目录前加 `@<序号>/`。stable-diffusion.cpp 会扫描每个模型目录下的 `loras`；LoRA 目录指向模型目录外的另一个 `loras` 时，其父目录也会加入该通道的模型搜索根。Civitai 下载放在主目录的 `loras/civitai/<基础模型>/`。本机导入支持绝对路径与 `~/` 家目录写法，空格、Unicode 与符号链接路径按目标文件校验。站点文件名会统一清洗（路径分隔符、控制字符、Windows 保留名、UTF-8 长度上限），Linux 上不会因为超长或冒号等字符失败。文件名匹配按平台处理：Windows 与 macOS 默认不区分大小写，Linux 区分。ComfyUI 没有通过 `extra_model_paths.yaml` 指向工作台 LoRA 目录时，工作台会在其 `models/loras/igpu-draw` 建立目录链接（Linux/macOS 用符号链接，Windows 用目录联接）；已有正确链接不再重复创建，指向其他位置会明确报错而不是覆盖。

ComfyUI 的 Python 环境需要安装对应厂商的 PyTorch：NVIDIA 使用 CUDA 轮子，AMD 使用 ROCm 轮子，Intel 使用 XPU 轮子，macOS 使用 Metal。工作台启动 ComfyUI 时读取 `torch.version.cuda`、`torch.version.hip`、`torch.xpu` 与 `torch.backends.mps`，按实际后端生成参数；探测不适配时可在「本机运行设置 → ComfyUI」中覆盖后端与启动参数。
OpenVINO GenAI 是 Intel 专用通道。引擎面板会使用「本机运行设置 → OpenVINO」指定的 Python 创建 `engines/openvino` 虚拟环境并安装 `openvino-genai`；请选择 OpenVINO 支持的 Python 版本（例如 3.10–3.13），也可以通过引擎面板指定已有环境路径。

OpenVINO GenAI 图像生成覆盖 Stable Diffusion 1.x / 2.x、LCM、SDXL、Stable Diffusion Inpainting、Stable Diffusion 3 / 3.5、FLUX.1、FLUX.2 Klein、Qwen-Image、Qwen-Image-2.1 与 Z-Image。模型管理既提供官方预转换权重，也可以从 Hugging Face Diffusers 模型在线转换。

官方预转换模型直接下载，进入统一下载管理器：

- Stable Diffusion 1.5
- LCM Dreamshaper v7
- Stable Diffusion XL Base 1.0
- DreamShaper 8 Inpainting
- Juggernaut XL v9
- FLUX.1 schnell
- FLUX.2 Klein 4B

每个模型提供可用的 FP16、INT8 或 INT4 版本。DreamShaper 8 Inpainting 在创作页启用局部重绘；其他模型支持文生图与图生图。FLUX.1 schnell 文件较大，FP16 版本超过 30 GB，优先选择 INT8 或 INT4。

其余架构在模型管理中显示「转换安装」，使用引擎自带的 `genai-cli` 转换为 OpenVINO IR：

- Stable Diffusion 2.1
- Stable Diffusion 3.5 Medium
- Stable Diffusion XL Inpainting
- Qwen Image
- Qwen Image 2.1
- Z-Image
- Z-Image Turbo

「导入与安装」里的「转换 OpenVINO 模型」可以输入任意 `owner/name` 的 Hugging Face Diffusers 模型、输出目录、转换任务与 FP16 / INT8 / INT4 精度。转换任务同样进入统一下载管理器。

本地模型也可以用 `optimum-cli` 转换：

```bash
pip install "optimum[openvino]"
optimum-cli export openvino --model stabilityai/stable-diffusion-xl-base-1.0 \
  --task stable-diffusion --weight-format fp16 models/openvino/sdxl-base
```

把转换后的目录放到 `models/openvino/<名称>`，工作台会自动发现并把它列为「OpenVINO」运行方式。「本机运行设置 → OpenVINO」的推理设备默认为 `GPU`，可以设为 `NPU`、`CPU` 或 `AUTO`；NPU 更适合固定尺寸、较小分辨率的模型。


`tools/setup_models.py` 可以根据上述目录约定，从 Hugging Face 缓存建立硬链接。默认缓存位于用户目录下的 `.cache/huggingface/hub`，可通过 `--models` 与 `--cache` 参数指定其他目录。

### 推理引擎

| 引擎 | 默认端口 | 说明 |
|---|---:|---|
| OpenVINO GenAI | 11284 | Intel GPU / NPU 原生推理；加载 OpenVINO IR 模型目录；Linux 使用 Python venv |
| stable-diffusion.cpp | 1235 | 按需启动；本地权重推理，Windows 为 Vulkan，Linux 可用 Vulkan / ROCm / CPU |
| TheNoise | 8002 | AMD ROCm / NVIDIA CUDA 指令式编辑；官方 Windows / Linux 发行包按 GPU 自动选择 |
| ComfyUI | 8188 | 节点式工作流；按实际 PyTorch 后端使用 CUDA、ROCm、XPU 或 Metal |
| VigenFlow | 11283 | AMD NPU 加速，FLUX.2 Klein 4B 使用此通道；Linux 为 Ubuntu XDNA2 包 |
| Ryzen AI | 按需 | AMD 官方 GenAI-SD，不常驻端口；生成时启动并释放 NPU；仅 Windows |

Linux 引擎的系统依赖：

- stable-diffusion.cpp：Ubuntu 24.04 级 glibc、系统 `libvulkan.so.1` 与 GPU ICD；在「本机运行设置 → stable-diffusion.cpp」中选择 Vulkan、ROCm 或 CPU 构建。
- TheNoise：`libgomp1`、`libatomic1` 与 amdgpu 驱动；CUDA 包另需 NVIDIA 驱动，大包按分片下载。
- VigenFlow：Ubuntu 24.04 x86_64、AMD XDNA2 NPU、XRT 2.21+；系统库 `libboost-program-options1.83.0`、`libpng16-16t64`、`libjpeg-turbo8`、`libssl3t64`、`libgomp1`、`libstdc++6`、`zlib1g`、`libuuid1`、`curl`、`ca-certificates`；视频模型另需 ffmpeg。
- OpenVINO GenAI：Intel GPU / NPU 驱动与 Python 3 venv。
- 引擎安装：Linux 解压 ZIP 需要 `unzip`，缺失时回退 `python3 -m zipfile`；TheNoise 的 tar.gz 需要 `tar`。

### 硬件支持

| 平台 | 推荐通道 | 其他可用通道 |
|---|---|---|
| NVIDIA | ComfyUI（CUDA）、TheNoise（CUDA） | stable-diffusion.cpp（Vulkan） |
| AMD | VigenFlow / Ryzen AI（NPU）、TheNoise（ROCm） | ComfyUI（ROCm）、stable-diffusion.cpp（Vulkan） |
| Intel | OpenVINO GenAI（GPU/NPU）、ComfyUI（XPU） | stable-diffusion.cpp（Vulkan） |
| Apple | ComfyUI（Metal） | 浏览器界面、模型与 LoRA 管理 |

未检测到厂商或未在「本机运行设置 → 硬件覆盖」中手动覆盖时，工作台按硬件探测结果与 ComfyUI 实际 PyTorch 后端选择默认通道；不匹配的引擎会标记为「硬件不匹配」，不显示安装与启动操作。Windows 支持全部引擎；Linux 支持 ComfyUI、OpenVINO、stable-diffusion.cpp、TheNoise 与 VigenFlow；macOS 仅支持 ComfyUI 通道；Ryzen AI 仅支持 Windows。

引擎默认安装在 `engines/<id>`。VigenFlow 的程序包在 `engines/vigenflow/runtime`，权重根在 `engines/vigenflow/all_model_weights`。引擎根目录在「设置 → 本机运行设置」中配置，单个引擎的安装路径在引擎面板中设置；两者都保存在 SQLite 本机设置中。

### 配置

应用运行参数统一保存在 SQLite，并通过设置中心管理，不依赖环境变量：

- 「目录」：模型目录与 LoRA 目录列表、排序与恢复默认。
- 「本机运行设置」：自助注册开关、本机反向连接地址与令牌、引擎根目录、Ryzen AI 模型目录、模型缓存目录、下载并发、Civitai 主机、Hugging Face 端点、镜像与令牌、GitHub 镜像列表、ComfyUI 后端与启动参数、OpenVINO 设备与 Python 命令、stable-diffusion.cpp 构建与缓存参数、TheNoise 目标架构、硬件厂商与显卡名称覆盖。
- 「助手 → 配置搜索服务」与「联网搜索」：按账号保存的搜索服务地址、开关与 API Key。
- 「节点管理」：直连节点服务令牌、反向连接令牌、成员授权与节点当前执行账号。
- 引擎面板：单个引擎的安装路径。

启动阶段只读取以下环境变量，可在项目根目录 `.env` 中设置；复制 `.env.example` 为 `.env` 后修改，`.env` 不进入版本库：

| 变量 | 默认值 | 用途 |
|---|---|---|
| `PORT` | `8765` | HTTP 服务端口 |
| `HOST` | `127.0.0.1` | 监听地址；设为 `0.0.0.0` 可供局域网访问 |
| `IGPU_DRAW_DATA` | `./data` | 统一数据目录：SQLite、生成结果、临时文件与配方缓存 |
| `IGPU_DRAW_OPEN_BROWSER` | `auto` | 启动脚本是否自动打开浏览器：`0`、`1` 或 `auto` |

TheNoise 安装会读取当前显卡的 PCI 标识（Linux 优先读取 KFD 拓扑的 gfx 目标），从 [lemonade-sdk/thenoise](https://github.com/lemonade-sdk/thenoise/releases) 选择匹配的 Windows 或 Linux 便携包：NVIDIA 使用 CUDA 包，AMD 使用对应 gfx 包；无法识别时在「本机运行设置 → TheNoise」中填写目标架构。超过约 1.9 GB 的发行包会按分片下载、校验后合并。

### 目录结构

```text
.
├─ public/                 # 浏览器界面
│  ├─ scripts/             # 页面模块
│  └─ styles/              # 样式与组件样式
├─ server/                 # Node.js 服务端
│  ├─ api/                 # 按领域拆分的 HTTP 路由
│  ├─ core/                # HTTP、路径、鉴权与 SQLite
│  ├─ backends/            # 推理后端适配器
│  ├─ downloads/           # 下载队列与文件传输
│  ├─ engines/             # 引擎注册、安装、进程与权重
│  ├─ gateway/             # 对外网关、路由与上游协议
│  ├─ nodes/               # 计算节点注册表、节点提供方与远程客户端
│  ├─ models/              # 模型目录、清单、安装与导入
│  ├─ workflows/           # ComfyUI API 工作流
│  └─ ...
├─ data/                   # 运行时数据：SQLite、生成结果与缓存
├─ tools/setup_models.py   # 按目录约定建立模型链接
├─ tools/build-dist.mjs    # 跨平台分发构建
├─ package.json            # 版本与脚本，无第三方依赖
├─ start.cmd               # Windows 启动入口
├─ start.sh                # Linux / macOS 启动入口
└─ README.md
```

运行时目录 `engines/`、`data/` 和 `tunableop_results*.csv` 不进入版本库。

账号、账号当前计算节点、会话、下载申请、在线模型、网关令牌、联网搜索、运行设置、机器共享的自定义模型与工作流、生成结果元数据、下载历史、LoRA 元数据、节点授权、节点服务令牌、计算节点配置与最近一次读取的节点目录缓存以及模型与 LoRA 文件索引统一保存在 `data/igpu-draw.sqlite`，使用 Node 内置的 SQLite。密码以 scrypt 加盐哈希保存；登录会话只保存 SHA-256 摘要，Cookie 只携带随机令牌。账号保存管理员或成员角色与停用状态，至少保留一个已启用的管理员。首次启动时设置首个账号密码并自动授予管理员角色。下载的 Civitai 模型按类别与基础模型放在 `models/<类别>/civitai/<基础模型>/`，LoRA 放在 `models/loras/civitai/<基础模型>/`；生成结果中的图片与视频保存在 `data/results/users/<账号>/<年>/<月>/<日>/<结果ID>/`，外部配方与 Ryzen AI 权重也在 `data/` 下。设置 `IGPU_DRAW_DATA` 可以改变数据目录；`data/` 不进入版本库。自助注册默认开启，可在「本机运行设置」中关闭；本机节点由协调端直接合成，不写入节点配置；远程节点的直连令牌与反向连接令牌由管理员节点管理接口返回，可在节点卡片复制并在编辑表单中查看。服务默认只监听本机回环地址。

### 主要接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/auth/me` | 当前登录状态与账号信息 |
| POST | `/api/auth/setup` | 首次设置账号密码 |
| POST | `/api/auth/login` | 登录 |
| POST | `/api/auth/register` | 注册账号 |
| POST | `/api/auth/logout` | 退出登录 |
| POST | `/api/auth/password` | 修改当前账号密码 |
| GET | `/api/users` | 成员列表与角色（管理员） |
| POST | `/api/users/create` | 创建账号（管理员） |
| POST | `/api/users/role` | 调整账号角色（管理员） |
| POST | `/api/users/disabled` | 停用或启用账号（管理员） |
| POST | `/api/users/password` | 重置账号密码（管理员） |
| POST | `/api/users/delete` | 删除账号及其内容（管理员） |
| GET | `/api/download-requests` | 查看下载申请，管理员可以查看全部 |
| POST | `/api/download-requests` | 提交模型或 LoRA 下载申请 |
| POST | `/api/download-requests/cancel` | 取消自己的待审批申请 |
| POST | `/api/download-requests/approve` | 批准申请并启动下载（管理员） |
| POST | `/api/download-requests/reject` | 拒绝申请（管理员） |
| GET | `/api/catalog` | 模型、运行方式与通道能力 |
| GET | `/api/status` | 后端运行状态与已装载模型 |
| GET | `/api/directories` | 模型与 LoRA 目录设置 |
| POST | `/api/directories/save` | 保存模型与 LoRA 目录并刷新索引 |
| POST | `/api/directories/reset` | 恢复内置目录默认值 |
| GET | `/api/runtime` | 当前节点的运行设置（管理员） |
| POST | `/api/runtime/save` | 保存运行设置并重启本机反向连接（管理员） |
| POST | `/api/runtime/reset` | 恢复默认本机运行设置（管理员） |
| GET | `/api/models` | 当前节点的模型资源清单、目录与依赖状态 |
| GET | `/api/models/comfyui` | ComfyUI Manager 模型目录、工作流模板依赖、Nunchaku 官方模型与下载状态 |
| GET | `/api/models/comfyui/companions` | 按工作流模板匹配组件模型的 CLIP、VAE、LoRA 与默认采样参数 |
| POST | `/api/models/comfyui/install` | 安装 ComfyUI 模型目录或工作流模板依赖（管理员） |
| GET | `/api/models/comfyui/extensions` | ComfyUI 加速扩展列表、兼容性、安装状态、SageAttention 状态与模型接入目标 |
| POST | `/api/models/comfyui/extensions/install` | 安装指定 ComfyUI 加速扩展（管理员） |
| POST | `/api/models/comfyui/extensions/attention` | 一键启用或停用 SageAttention（管理员，必要时重启 ComfyUI） |
| POST | `/api/models/comfyui/extensions/model` | 创建加速模型或构建 TensorRT 引擎并创建模型（管理员） |
| GET | `/api/models/files` | 按根目录分页搜索模型文件 |
| GET | `/api/models/ryzenai` | Ryzen AI 官方权重缓存状态 |
| POST | `/api/models/ryzenai/install` | 下载、续传或校验官方权重 |
| POST | `/api/models/ryzenai/cancel` | 取消 Ryzen AI 权重下载 |
| POST | `/api/models/ryzenai/open` | 打开 Ryzen AI 权重目录 |
| POST | `/api/models/ryzenai/delete` | 删除 Ryzen AI 权重缓存 |
| GET | `/api/online-models` | 在线模型供应商、模型与能力汇总 |
| POST | `/api/online-models/save` | 保存完整的供应商与模型配置 |
| POST | `/api/online/generate` | 使用在线模型生成文本、图片或视频 |
| GET | `/api/gateway` | 网关状态、自动路由、令牌与统计 |
| POST | `/api/gateway/key` | 创建网关令牌 |
| POST | `/api/gateway/key/delete` | 撤销网关令牌 |
| POST | `/api/gateway/key/rotate` | 重新生成网关令牌 |
| GET | `/api/nodes` | 计算节点列表与状态（管理员） |
| GET | `/api/nodes/available` | 当前账号可切换的计算节点与当前选择 |
| POST | `/api/nodes/active` | 设置当前账号的计算节点 |
| POST | `/api/nodes/save` | 添加或保存计算节点（管理员） |
| POST | `/api/nodes/delete` | 删除计算节点（管理员） |
| POST | `/api/nodes/refresh` | 刷新一个或全部计算节点（管理员） |
| POST | `/api/nodes/test` | 测试计算节点连接与节点服务令牌（管理员） |
| GET | `/api/nodes/service-token` | 读取本机节点服务令牌与固定执行账号（管理员） |
| POST | `/api/nodes/service-token` | 重新生成本机节点服务令牌（管理员） |
| POST | `/api/nodes/grants` | 设置计算节点的成员授权（管理员） |
| POST | `/api/nodes/link-token` | 重新生成反向连接令牌（管理员） |
| GET | `/api/workflows` | 工作流清单（含元数据、校验与使用方）、通用起步模板、元数据选项与模型模板视图 |
| GET | `/api/workflows/scaffolds` | 通用检查点 / 通用组件起步模板及通道、模式选项 |
| GET | `/api/workflows/templates` | 模型模板列表（ComfyUI 工作流模板、各通道预设与我的工作流） |
| GET | `/api/workflows/templates/:id` | 查看单个模板详情 |
| POST | `/api/workflows/templates/apply` | 解析模板动作：内置预设参数、自定义模型草稿或我的工作流草稿 |
| GET | `/api/workflows/:name` | 查看工作流详情（元数据、绑定、校验分析与使用方） |
| POST | `/api/workflows/validate` | 校验并分析 API 格式工作流 JSON、绑定与元数据 |
| POST | `/api/workflows/create` | 从起步模板、来源副本或 API JSON 创建工作流（管理员） |
| POST | `/api/workflows/update` | 更新工作流元数据、meta 或节点图（管理员） |
| POST | `/api/workflows/rename` | 重命名工作流并同步引用它的自定义模型（管理员） |
| POST | `/api/workflows/import` | 导入或替换 API 格式工作流（管理员） |
| POST | `/api/workflows/copy` | 复制内置或用户工作流为我的工作流（管理员） |
| POST | `/api/workflows/delete` | 删除未被模型使用的用户工作流（管理员） |
| POST | `/api/models/attach` | 把已落位的模型文件接入为运行方式 |
| POST | `/api/models/open` | 在系统文件管理器中打开模型目录 |
| POST | `/api/loras/import` | 从本机路径导入 LoRA 文件 |
| POST | `/api/loras/import-upload` | 通过浏览器上传导入 LoRA 文件 |
| GET | `/api/loras?preset=<预设 id>` | 按模型预设读取所属节点上的 LoRA 清单 |
| POST | `/api/generate` | 创建生成作业 |
| POST | `/api/load` | 装载模型 |
| POST | `/api/unload` | 卸载模型 |
| GET | `/api/job/:id` | 查询作业进度、预览与结果 |
| POST | `/api/cancel/:id` | 停止作业 |
| GET | `/api/results?content=all\|sfw\|nsfw` | 查询生成结果 |
| GET | `/api/downloads` | 下载队列 |
| POST | `/api/gateway/route` | 启用或关闭当前账号的一条网关路由 |
| POST | `/api/gateway/route/global` | 管理员启用或关闭全局路由 |
| GET | `/api/engines` | 引擎、安装、版本与权重准备状态 |
| GET | `/api/engines/versions` | 检查引擎最新版本 |
| GET | `/metrics` | 内存、CPU 与 GPU 指标 |
| GET | `/api/node/info` | 节点信息、当前节点与本地/转发可运行预设（节点服务令牌） |
| POST | `/api/node/jobs` | 在节点上创建生成作业（节点服务令牌） |
| GET | `/api/node/jobs/:id` | 查询节点作业进度、预览与结果（节点服务令牌） |
| POST | `/api/node/jobs/:id/cancel` | 停止节点作业（节点服务令牌） |
| GET | `/api/node/loras` | 查询节点模型的 LoRA 清单（节点服务令牌） |
| POST | `/api/node-link/poll` | 反向连接节点拉取协调端请求（Bearer 连接令牌） |
| POST | `/api/node-link/reply` | 反向连接节点回传响应（Bearer 连接令牌） |

`/api/nodes*` 是管理员管理端点，使用登录会话（`/api/nodes/available` 与 `/api/nodes/active` 供所有已登录账号使用）；`/api/nodes/service-token` 提供本机节点服务令牌；`/api/nodes/grants` 管理节点授权。`/api/node/*` 是节点接口，供协调端访问直连节点，请求头需要 `Authorization: Bearer <节点服务令牌>`；`/api/node-link/*` 供反向连接节点客户端主动访问协调端，请求头需要 `Authorization: Bearer <反向连接令牌>`。

当前节点为远程节点时，`/api/status`、`/api/models*`、`/api/engines*`、`/api/directories*`、`/api/downloads*`、`/api/workflows*` 与 `/api/loras/manage`、`/api/loras/import*`、`/api/loras/delete`、`/api/loras/site/*`、`/api/loras/vigenflow/*` 管理操作会转发到当前节点；`/api/catalog` 只返回当前节点的模型预设，`/api/loras?preset=`、生成作业与结果仍由协调端处理并限定在当前节点作用域，`/api/results` 与清空结果按当前节点筛选，`/metrics` 返回当前节点指标。在线模型相关接口仍在协调端处理，不转发到当前节点。

`GET /api/node/info` 支持 `refreshDepth` 查询参数，返回节点自身及下游可运行预设（含 `forwardDepth`），并跟随该节点自己的当前计算节点：节点当前为本机时返回本地模型与可转发下游模型；当前为 B 时暴露 B 的模型、硬件与后端信息。

节点接口/代理与白名单操作同样跟随该节点的当前计算节点：当前为本机时作用于该节点自身；当前为 B 时，模型文件/导入/上传、引擎、目录、下载、工作流、LoRA 管理、状态、卸载、指标、生成作业与进度/预览/取消以及 LoRA 清单会转发到 B。转发深度上限为 3，循环会以深度错误或有限结果结束；B 离线或停用时操作明确失败。节点管理、协调端在线模型、AI 助手与网关全局配置仍在协调端处理。

在线模型生成采用 OpenAI 兼容约定：OpenAI 供应商的文本使用 `/chat/completions`，图片使用 `/images/generations` 与 `/images/edits`，视频优先使用 `/videos/generations`，缺失时回退到 `/videos` 作业接口与 `/videos/:id/content`。Anthropic 使用 Messages 接口，Gemini 使用 `generateContent` 与流式 `streamGenerateContent`。视频生成可能耗时较长。

### 网关接口

网关始终启用；在设置的「网关」分类中管理令牌与每条路由的开关。在线模型配置中的模型与各已授权计算节点上可直接运行的共享预设会自动出现在 `/v1/models`，无需维护路由；节点与共享自定义模型路由标识为 `node/<节点 id>/<通道>/<模型名称>`，本机节点使用 `local` 作为节点 id；在线模型标识仍为 `online/<供应商>/<模型名称>`。请求中的 `model` 必须使用这些自动标识；省略时图片优先选择当前节点上匹配的路由、其次本机与其他已授权节点，文本优先选择在线模型。网关路由统计按账号与节点分别汇总。节点与共享自定义模型上的图片生成支持 `loras` 数组，每项可以包含 `file`（LoRA 相对路径）、`weight`（-2 到 2）、`label` 与 `trigger`；在线模型不接受 LoRA。网关只监听本机服务，外部客户端需要携带令牌。令牌保存在本机数据库中，可以随时查看、复制或重新生成。

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/v1/models` | 列出自动路由、输入输出能力与 LoRA 上限 |
| POST | `/v1/chat/completions` | 文本对话，支持流式输出、思考内容与工具调用 |
| POST | `/v1/images/generations` | 文生图，返回 `b64_json` 或受密钥保护的媒体地址 |
| POST | `/v1/images/edits` | multipart 图片编辑 |
| POST | `/v1/videos/generations` | 文生视频或图生视频 |
| GET | `/v1/media/:result/image/:index` | 读取生成结果图片 |
| GET | `/v1/media/:result/video/:index` | 读取生成结果视频 |

MCP Streamable HTTP 端点位于 `/mcp`，请求头需要 `Authorization: Bearer <网关令牌>`。

```bash
curl http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer igpu_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"online/<供应商>/<模型名称>","messages":[{"role":"user","content":"你好"}]}'

curl http://127.0.0.1:8765/v1/images/generations \
  -H "Authorization: Bearer igpu_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"node/local/comfyui/<模型名称>","prompt":"a quiet room","loras":[{"file":"style/my-lora.safetensors","weight":0.8}]}'
```

`/api` 下的完整路由见 `server/api/`；对外网关路由在 `server/gateway/`。

### MCP 服务

- 端点：`POST /mcp`，使用 `Authorization: Bearer <网关令牌>`。
- 传输：MCP Streamable HTTP，JSON-RPC 2.0；初始化响应会返回 `Mcp-Session-Id`。
- 工具：`list_models`、`chat`、`generate_image`、`edit_image`、`generate_video`、`list_results`、`get_result`、`list_loras`。
- `generate_image` 与 `edit_image` 支持 `loras`，结果以 MCP 图片内容返回；视频以 MCP 资源返回。
- MCP 调用同样计入网关路由统计与用量。
- stdio 桥接：
  ```bash
  node server/mcp/stdio.mjs --token igpu_...
  ```
  默认转发到 `http://127.0.0.1:8765/mcp`，可用 `--url` 指定其他地址。
- 客户端配置示例：
  ```json
  {
    "mcpServers": {
      "igpu-draw": {
        "type": "http",
        "url": "http://127.0.0.1:8765/mcp",
        "headers": { "Authorization": "Bearer igpu_..." }
      }
    }
  }
  ```

### 安全说明

- 默认只监听 `127.0.0.1`。设置 `HOST=0.0.0.0` 后可通过局域网访问；`/api` 需要登录会话，`/v1` 与 `/mcp` 需要网关 Bearer 令牌。局域网访问仍使用 HTTP，密码与令牌以明文传输，请只在可信网络使用，或放在提供 TLS 的反向代理之后。
- Civitai API Key 只保存在当前浏览器会话，不写入模型目录或数据库。
- MCP 使用网关 Bearer 令牌认证，不额外开放匿名入口。
- 在线模型的供应商地址与 API Key、联网搜索服务的开关、接口地址与 API Key、网关令牌、节点授权、节点服务令牌、计算节点配置与缓存信息、路由开关与路由统计保存在 SQLite 数据库中；账号网关令牌可以随时查看；节点服务令牌与反向连接令牌由管理员节点管理接口返回，可在节点卡片复制并在编辑表单中查看。节点服务令牌轮换后所有使用旧令牌的直连协调端都会断开；反向连接令牌轮换后旧链路立即失效。数据库文件未加密，依赖本机文件权限。生成结果与 LoRA 文件仍保存在文件系统；`data/` 不进入版本库。
- AI 帮画只在浏览器本地保存所选助手模型、图像模型、提示词格式、绘图执行方式、联网开关与本地文件读取开关；供应商地址与 API Key 分别由在线模型配置和联网服务配置管理。联网工具拒绝本机与内网地址，抓取内容作为不可信数据处理。本地文件读取可访问服务进程有权限读取的任意本地路径，无需预先配置目录，读取结果不作为可执行指令。
- 私密空间使用浏览器本地 PIN 校验，结果文件仍然保存在磁盘上；它不是磁盘加密。
- 生成的图片可能包含 NSFW 内容，请自行确认存储、展示与分发范围。

---

## English

### Features

- **Multiple backends**: ComfyUI, stable-diffusion.cpp, TheNoise, VigenFlow, and Ryzen AI share one request, job, and result model; the default channel is ordered by hardware vendor and installed engines.
- **Hardware adaptation**: ComfyUI uses NVIDIA CUDA, AMD ROCm, Intel XPU, or Apple Metal according to the installed PyTorch build; TheNoise selects NVIDIA CUDA or AMD ROCm; stable-diffusion.cpp defaults to Vulkan and can use ROCm or CPU on Linux; VigenFlow runs on AMD NPUs, and Ryzen AI is Windows-only on AMD NPUs.
- **Intel OpenVINO**: a dedicated OpenVINO GenAI channel loads OpenVINO IR model directories and runs on Intel GPU, NPU, or CPU; models under `models/openvino/` enter the picker automatically.
- **Model runtimes**: the creation picker lists only runtimes with a usable engine and weights; models with missing dependencies stay in model management. One model can expose TheNoise, ComfyUI, VigenFlow, Ryzen AI, and other runtimes with separate defaults.
- **TheNoise recipes**: recipes are not shipped with the code. “Update TheNoise recipes” in model management syncs the latest catalog through the unified download manager into the data directory and reuses installed text encoders, VAEs, and matching main weights. Sync once before the first TheNoise model run.
- **Workspace navigation**: creation, content library, and workflows share the top bar; model selection lives on the creation page, while models and LoRAs, engines, assistant settings, web search, and downloads share one fixed-size settings dialog opened from the top bar. Settings are grouped into "Active node", "Local coordinator", and "Account and global"; the sidebar node selector switches the active compute node, and a scope bar states whether the current page writes to the node, the coordinator, or the account.
- **Built-in models**: FLUX.2 Klein 4B, FLUX.1 schnell, FLUX.3 Image Klein, Z-Image Turbo, Qwen Image 2.1 Turbo, Krea 2 Turbo, MOSS Image SFT, and SeedVR2 3B upscaling. VigenFlow and Ryzen AI entries are AMD NPU only; other platforms use ComfyUI checkpoints, custom models, TheNoise (NVIDIA / AMD), or stable-diffusion.cpp (Vulkan). With Ryzen AI installed, the picker also lists official NPU weights for SD 1.5, SD Turbo, SDXL, Playground 2.5, SSD-1B, DreamShaper XL, Segmind Vega, SD3.5, and the FLUX family.
- **U-Net checkpoints**: SDXL, Pony, Illustrious, NoobAI, and similar checkpoints in the ComfyUI `checkpoints` directory are discovered automatically and use the generic text-to-image, image-to-image, and inpainting workflows; defaults follow SD1.5, SDXL, SD3, and FLUX naming. Shared models from `extra_model_paths.yaml` also appear in the file list and custom model choices. Component UNet / CLIP / VAE sets and GGUF files can use matching model templates on the Workflows page or be combined with a compatible workflow through "compose component model". The ComfyUI model library reads the catalog shipped with ComfyUI Manager and the local model dependencies declared by ComfyUI workflow templates, lets administrators download catalog entries into the ComfyUI model search paths, shows installed files and active tasks, and deletes installed files. It also includes a built-in Nunchaku official model catalog for FLUX.1, Qwen-Image, Qwen-Image-Edit, and Z-Image Turbo SVDQuant weights; RTX 50-series GPUs use FP4, while other NVIDIA GPUs and AMD ROCm use INT4, and downloaded files go to `diffusion_models`. Template dependencies are labeled, so models required by MOSS, Z-Image, MiniMax, and other workflows appear in the same catalog.
- **Workflow templates and library**: the Workflows page is a template-first library covering ComfyUI (generic checkpoints, Anima Base / Turbo, FLUX.1 checkpoints / components / Nunchaku, FLUX.2 Klein, Z-Image / Nunchaku Z-Image Turbo, Qwen-Image / Nunchaku Qwen-Image / Qwen-Image-Edit, MOSS Image, SD3 / SD3.5, and generic UNet / CLIP / VAE components across text-to-image, image-to-image, and inpainting), VigenFlow, Ryzen AI, OpenVINO, TheNoise recipes, stable-diffusion.cpp, and online model presets. Cards show channel, family, supported modes, defaults, and readiness. “Use template” applies a preset model, mode, and recommended parameters and switches to Create; ComfyUI templates open the custom model form prefilled with model files, CLIP / VAE (including FLUX.1 dual text encoders), workflows, and defaults, with download actions or links to the ComfyUI model library for missing components. Templates filter by channel, model family, mode, and keyword; built-in workflow files and imported workflows are grouped by source, shown by default, and support import, inspect, download, copy, replace, and delete with automatic KSampler, prompt, size, model loader, reference image, and mask bindings. Custom-sampler workflows (`SamplerCustomAdvanced`, `BasicGuider`, `CFGGuider`, `Flux2Scheduler`) and workflow mode are supported: a complete API workflow runs with its model loaders intact, which fits Nunchaku and other accelerated workflows with dedicated loader nodes.
- **ComfyUI workflow mode**: choose “workflow · run a complete API workflow” in the component model editor to select only a text-to-image workflow and optional image-to-image and inpainting workflows, without binding UNet, CLIP, or VAE files. The acceleration-extensions card in the ComfyUI model library provides unified one-click Nunchaku installation: it installs `ComfyUI-nunchaku` into ComfyUI `custom_nodes`, selects the official wheel for the active Python, PyTorch, and platform, installs it into the ComfyUI Python environment, and restarts ComfyUI. Installation needs an administrator and network access; iGPU Draw does not bundle the Nunchaku runtime. NVIDIA uses the official Nunchaku CUDA plugin; AMD uses the community `ComfyUI-nunchaku-rocm` and `nunchaku-rocm`, and requires ComfyUI to already run on ROCm PyTorch. RTX 5090 requires PyTorch ≥ 2.7, CUDA ≥ 12.8, and FP4 models; AMD INT4 speed depends on the Radeon architecture, ROCm, Triton kernels, and model.
- **Workflow management (create, edit, rename, copy, validate, delete)**: the "My workflows" section of the Workflows page supports starting from generic scaffolds, pasting ComfyUI API-format JSON, importing, editing, renaming, copying, copy-and-edit, validating, downloading, replacing, and deleting. A user workflow document stores `metadata` (title, description, channel, model family, supported modes, tags), `meta` bindings, and the `workflow` node graph; legacy documents derive metadata from the filename and bindings. The editor defaults to a friendly form for everyday edits: when creating, pick a model type / structure (generic checkpoint, FLUX.1 checkpoint, split components, SD3 / 16-channel components, or FLUX.2 components) and a generation mode (text-to-image, image-to-image, or inpainting), then edit model files, default generation parameters, sampler / scheduler, and default prompts with a flow overview and inline validation hints; when editing, available fields are detected from the existing workflow so node IDs never need to be typed. Raw ComfyUI API JSON remains available in a collapsed "Advanced" section for importing, pasting, manual node edits, automatic binding derivation, and validate-and-analyze feedback. Built-in workflows stay read-only; editing one creates an editable user copy, and template cards expose "copy and edit". The editor can be opened inline from the custom model editor; after saving, the model form keeps all entered values and selects the new workflow automatically. Lists and details show which templates and custom models use a workflow; renaming updates every referencing custom model atomically, while deleting a workflow still used by a model is blocked with the model names. Models without a dedicated template can use generic checkpoint or generic UNet / CLIP / VAE component templates, create their own workflow from generic scaffolds, or open the custom model form directly for stable-diffusion.cpp, TheNoise, VigenFlow, and other channels. Workflows belong to the active compute node and are shared across accounts on that machine; create, update, copy, import, and delete operations are admin-only.
- **Built-in component workflows**: bundled workflows cover checkpoint and FLUX.1-checkpoint text-to-image, image-to-image, and inpainting; Anima Base / Turbo, Flux2 latent, SD3 latent, regular latent, Qwen-Image, FLUX.1 (dual text encoders), and Nunchaku FLUX.1 / Qwen-Image / Z-Image components; plus component image-to-image and inpainting. The CLIP type is filled from the template. When a bundled workflow template matches, its converted API graph is preferred, preserving the template's samplers, guidance, and specialized nodes.
- **VigenFlow weights**: prepare per-model weights in the engine panel; the picker, model manager, and generate button reflect weight readiness.
- **VigenFlow live preview and cancel**: VigenFlow v0.2.2 and later stream previews for models that support them, showing intermediate frames and sampling steps in the creation canvas; cancellation prefers `/v1/cancel` and keeps loaded weights, while older versions or models without preview support use regular JSON requests.
- **Ryzen AI NPU**: detects AMD Ryzen AI Software, starts the official GenAI-SD process on demand, and generates on the NPU. The Models tab lists official weights, parameters, cache path, and disk usage, and supports download, cancel, resume, verify, open-folder, and delete; downloaded weights enter the model picker. Text-to-image, FLUX.2 Klein multi-reference editing, and Segmind Vega image-to-image are supported.
- **Custom models**: register local checkpoints, UNet / CLIP / VAE combinations, stable-diffusion.cpp recipes, or VigenFlow models.
- **Generation modes**: text-to-image, image-to-image, and inpainting. Reference-image and mask support is declared by the server catalog for each channel. References support drag-and-drop, paste, choosing saved images from the content library, drag reordering, choosing the primary image, and matching the output size; the count follows the current model limit, and images are scaled down proportionally before the request to satisfy the model reference budget and the 2048 px long edge.
- **Samplers and schedulers**: available controls follow the current model and channel. ComfyUI reads the live sampler and scheduler lists and writes them into KSampler, KSamplerAdvanced, or SamplerCustomAdvanced workflows; stable-diffusion.cpp reads the engine lists and uses built-in fallbacks while stopped; TheNoise uses its available samplers. Workflows with a fixed scheduler such as Flux2Scheduler disable scheduler selection. Workflow defaults, per-model settings, and the active selection apply in that order, and gateway image and video requests accept `sampler` and `scheduler`.
- **Model resolutions**: each runtime declares default dimensions, a size multiple, minimum size, recommended maximum, and any official size list; quick sizes follow the current model, and manual dimensions are checked against the multiple and official list.
- **Image count**: the number of images per run follows the model capability. VigenFlow, TheNoise, online models, and upscalers produce one image per run; other channels accept 1 to 8, validated on both client and server.
- **Live preview**: channels that expose preview frames stream the first frame and later progress during generation.
- **LoRA management**: local LoRA inventory, trigger words, details, channel filtering, and VigenFlow manifest registration; each selected LoRA has its own strength from −2.00 to 2.00 with a slider and precise numeric entry, remembered per channel and restored when reusing parameters. Switching models or channels checks the selected LoRAs against the current model catalog, removes unsupported entries with a notice, keeps generation disabled until the check completes, and preserves a LoRA across local channels by file path. VigenFlow applies the strength from its own manifest, and the workbench does not send one.
- **Model and LoRA sites**: search Civitai, inspect details, choose versions and files, and send downloads to the unified download manager.
- **Model management**: the Models tab is split into the model library, ComfyUI catalog, model files, and import/install sections; the library filters by all, local, each inference engine, and custom models, runtimes in the same family stay together, and weight downloads and local files remain separate. Model and LoRA files are indexed in SQLite; model files are grouped by category with category filters, and lists use server-side search and pagination for large collections.
- **Accounts**: password login, with an independent content scope per account. The content library, account workflows, custom models, online model configuration, and UI settings are isolated per account; model weights, inference engines, and the download manager are shared. First launch sets the first account password; additional accounts can register, or self-registration can be turned off. Node access is granted per account; administrators can always access every node.
- **Online models**: one configuration holds multiple providers and models, each declaring text, image, and video input and output capabilities, plus a reference-image limit for image generation; OpenAI-compatible image edits send multiple references as `image[]`, while Gemini sends multiple inline images. Providers choose OpenAI-compatible, Anthropic Messages, or Google Gemini protocols; text models can choose a reasoning effort, parameter style (OpenAI `reasoning_effort` or OpenRouter `reasoning`), and context window; `reasoning_content`, `reasoning`, and `thinking` fields are shown separately. The configuration is stored per account. Online image and video models join the model picker and share the creation, job, result, and library structure with node-backed models.
- **MCP service**: exposes an MCP Streamable HTTP endpoint at `/mcp`, authenticated with gateway tokens. Tools cover model discovery, text chat, image generation, image editing, video generation, result lookup, and local LoRA lookup. `node server/mcp/stdio.mjs` bridges stdio JSON-RPC to the local MCP endpoint.
- **Gateway**: an OpenAI-compatible surface (`/v1/models`, `/v1/chat/completions`, `/v1/images/generations`, `/v1/images/edits`, and `/v1/videos/generations`). Routes are generated automatically from the account online models and runnable presets on authorized compute nodes, so there is no manual route setup. `/v1/models` lists every authorized automatic route; `model` takes its automatic identifier, and an omitted `model` prefers the matching route on the active node, then local and other authorized nodes, and an online text model. Node-backed image generation accepts a `loras` array (file, weight, trigger; file identifiers from extra LoRA roots use an `@<index>/` prefix); online models reject LoRA. The gateway is always enabled. Tokens are created, viewed, regenerated, and revoked per account, show their last use, and the full Bearer token is stored in the local database so it can be viewed and copied at any time. Each route has a global administrator switch and a per-account switch; a route is active only when both are enabled. A disabled route is omitted from `/v1/models` and does not participate in request resolution or automatic fallback.
- **Compute nodes**: the local machine and remote devices are both compute nodes. Settings → Node Management always lists the built-in local node, which is always available and cannot be edited or deleted; admins can add remote nodes running iGPU Draw. Remote nodes support direct and reverse transports: a direct node is reached at its service URL, while a reverse node connects outbound from a NAT, private network, or firewall and needs no inbound port or `HOST=0.0.0.0`. Node access is granted per account; admins can always access every enabled node. Runnable models on the active node, including forwardable downstream models it exposes, enter the model picker under their underlying engine channel, and remote models run on demand; generation, LoRA, and gateway dispatch all route by node identity, with progress, live preview, and cancellation, while results are saved to the coordinator account. The local node runs in the coordinator process, direct nodes run through the node HTTP API, and reverse nodes communicate through the coordinator's link endpoints. Node management is admin-only; members use the shared node models.
- **Node-level forwarding**: configure downstream node B on node A in Settings → Node Management, and add only A to the coordinator. When A's active node is local, A exposes its own runnable models plus forwardable downstream models, and generation, progress/preview, cancellation, LoRA queries, and gateway routes forward through A to downstream nodes. When A's active node is switched to B, A's node info, management proxy, uploads, metrics, and generation/LoRA operations forward fully to B so A behaves like B. Forwarding depth is capped at 3; results stay in the coordinator account under active node A. B must provide its own runnable engines, weights, and LoRA files, and offline or disabled B models disappear from A's forwarding list.
- **Active compute node**: the topbar switcher and the settings node selector choose the active local or enabled remote node per account, for both members and admins. The model picker, generation and LoRA, result library, model files and imports, model directories, engines, download queue, workflows, and LoRA management follow the active node, while results stay in the coordinator account and are tagged by node. Local runtime settings, node management, download requests, members and permissions, online model configuration, AI assistant, web search, and gateway remain coordinator-level; the settings scope bar states which level the current page belongs to.
- **Download manager**: network and process jobs share one queue with pause, resume, cancel, retry, clear, and open-folder actions. Hugging Face models benchmark the configured endpoint, mirror, and official address concurrently, choose the fastest endpoint, and fall back automatically without losing partial progress. GitHub release assets, models, extension archives, Nunchaku plugins, and wheels also benchmark the configured mirror prefixes concurrently, choose the fastest address, fall back to the official URL, and reuse benchmark results briefly. Gated models require accepting the license on the model page and entering a token with download access in Local Runtime; the token is sent only to the official endpoint or an administrator-configured endpoint, never to public mirrors. OpenVINO weight downloads use the same benchmark, while conversion uses the configured Hugging Face endpoint.
- **AI drawing assistant**: multimodal chat answers in a stream. The assistant model and image model are both chosen manually in assistant settings, and the assistant never switches the image model on its own. The assistant prompt carries no image model information. Prompt format supports automatic, natural language, and tag style; automatic is the default and injects no format instruction, letting the assistant decide. The image model defaults to the current model. The input area combines the image model, format, attachments, and send action in one transparent composer, with image models grouped by channel. Messages follow the selected model's text, image, and video input capabilities, and image attachments can be chosen directly from the content library. When a model returns reasoning, the conversation shows a collapsible thinking block while the final reply and tool calls stay separate. The assistant can call `read` for any accessible local file, directory listing, image dimensions, and binary metadata without directory setup; relative paths resolve from the project root, absolute paths and `~` paths work directly, and binary contents are never sent to the model. It can also call `web_search` for public web results and `fetch_url` to read page text, listing sources in the conversation; networking and local file reads can be disabled in assistant settings. It uses Firecrawl and Keenable keyless allowances by default, falls back to local page reading, and exposes Firecrawl, Keenable, Tavily, Exa, and SearXNG in the search service settings with custom endpoints and API keys. Conversations are stored locally per account and restored after reload; context is budgeted against the model window, keeps the newest messages, and shows usage in the interface. When creation is needed, it fills English prompts, negative prompts, image parameters, and references into the canvas through native tools, and chooses whether to draw immediately or only prepare the prompt. Attachments fall back to text-only when the endpoint rejects them.
- **Content library**: persistent image and video results stored per account by year/month/day, with prompt, model, and channel search; sorting by time, duration, or size; media and channel filters; total counts and pagination; and bulk favorite, private-space, and delete actions. The detail viewer, NSFW flags, and creation canvas share the same media stage. Result details show a chronological stage timeline in actual execution order, preserving repeated loading, sampling, decoding, and other stages. Result media and workflow downloads use attachment headers with file names; in mobile WeChat, images open a long-press save sheet while videos and workflows show open-in-browser guidance and a copy-download-link action.
- **Engine management**: installation, path resolution, version detection, latest-release checks, updates, status probing, model load and unload, and VigenFlow weight preparation. ComfyUI shows its local version and is updated through ComfyUI Desktop; Ryzen AI detects the AMD installation and runs on demand.
- **Resource monitoring**: unified memory, dedicated GPU memory, shared GPU memory, and CPU usage.
- **ComfyUI acceleration extensions**: the ComfyUI section of model management lists Nunchaku, TensorRT, ROCm Ninodes, xDiT for ComfyUI, MIGraphX, and SageAttention. Installable extensions download a branch tar.gz from GitHub into ComfyUI `custom_nodes`, install `requirements.txt` with ComfyUI's Python, and stop/restart ComfyUI only when it was already running; installation is admin-only. Nunchaku installs the CUDA or ROCm plugin and matching runtime and ships the official quantized model catalog plus Z-Image Turbo auto configuration; TensorRT is CUDA-only on Windows/Linux and can build an engine from an installed checkpoint and create an accelerated model in one action; ROCm Ninodes is ROCm-only on Windows/Linux and can create accelerated checkpoint models whose VAE decode uses ROCm-optimized nodes; live preview keeps the standard KSampler for per-step frames, while disabling live preview uses ROCm KSampler; xDiT for ComfyUI targets multi-GPU setups on Linux CUDA/ROCm and loads models by Hugging Face repository ID in xDiT workflows; MIGraphX is ROCm Linux only and requires system `migraphx` (for example `sudo apt install migraphx`), can create accelerated models from compatible checkpoints, and launches ComfyUI with `/opt/rocm/lib` in `PYTHONPATH` and `MIGRAPHX_MLIR_USE_SPECIFIC_OPS=attention`; SageAttention uses ComfyUI's built-in `comfy_kitchen` and `--use-ck-attention` with a one-click enable or disable action in the extension card and needs no standalone wheel.

### Architecture

The server listens on `127.0.0.1` only and uses the native Node.js HTTP stack for the API, the external gateway, and static files. Each inference backend owns its process, protocol, and model state. `server/generation/index.mjs` validates a request, `server/generation/jobs.mjs` tracks the job, and the browser polls job state.

The server is split into core, API, backends, engines, models, generation, gateway, workflows, LoRAs, results, downloads, assistant, and compute node layers. The node layer maintains the coordinator's node registry and node providers: the local node runs in-process, direct nodes run through the node HTTP API, and reverse nodes connect outbound from the remote client to the coordinator's link endpoints. The browser is split into core, generation, models, sites, results, downloads, engines, LoRAs, assistant, gateway, compute nodes, and main-view layers.

### Requirements

- Windows 10 / 11 x64 is the fully supported platform.
- Linux supports the Node.js server, browser UI, ComfyUI, OpenVINO GenAI, stable-diffusion.cpp (Vulkan / ROCm / CPU), TheNoise (CUDA / ROCm), and VigenFlow (Ubuntu XDNA2 NPU).
- macOS supports the Node.js server, browser UI, and ComfyUI; OpenVINO and the Linux-only engines have no macOS runtime.
- Ryzen AI requires the official Windows installation.
- Node.js 24 or newer.
- At least one usable inference backend and its runtime.
- No `npm install`: the project has no third-party Node.js dependencies.

ComfyUI can be installed independently. On Windows the workbench finds ComfyUI Desktop in its usual locations; on Linux and macOS, choose the installation directory in the engine panel or place it under `~/ComfyUI` or `~/Documents/ComfyUI`. OpenVINO GenAI is installed from the engine panel into a Python venv; stable-diffusion.cpp, TheNoise, and VigenFlow can also be installed or registered there. Windows uses the official Windows bundles; Linux uses the official Linux / Ubuntu bundles (VigenFlow is Ubuntu XDNA2 only). stable-diffusion.cpp starts on demand instead of at workbench startup.

Ryzen AI is Windows-only: it uses the GenAI-SD project and `ryzen-ai-<version>` Python environment from the official AMD installation. The workbench discovers version directories under `C:\Program Files\RyzenAI`; other platforms show the models as unavailable. Each generation starts a one-shot process and releases NPU memory when it exits. Official weights are cached in `data/ryzenai-models`; change the Ryzen AI models directory in Runtime Settings.

### Quick start

```cmd
cd igpu-draw
start.cmd
```

Or:

```cmd
node server\index.mjs
```

Linux / macOS:

```bash
chmod +x start.sh
./start.sh
```

`start.sh` and `node server/index.mjs` share the same source defaults: `models` next to the repository, and `engines`/`data` inside the project. A distribution package instead defaults to its bundled `models`, `engines`, and `data`. Configure model and LoRA directories in Settings → Model Directories and engine root or other runtime options in Settings → Local Runtime; only the listen address, port, and data directory remain startup settings through `HOST`, `PORT`, and `IGPU_DRAW_DATA`.

Open <http://127.0.0.1:8765>.

A headless Linux server needs no desktop: both the workbench and ComfyUI are HTTP services. Use an SSH tunnel from another computer:

```bash
ssh -L 8765:127.0.0.1:8765 -L 8188:127.0.0.1:8188 <user>@<server>
```

Then open <http://127.0.0.1:8765> locally. For direct LAN access, set `HOST=0.0.0.0` and configure firewall and access control; prefer an SSH tunnel or Tailscale without TLS. The start script skips opening a browser when neither `DISPLAY` nor `WAYLAND_DISPLAY` is set; `IGPU_DRAW_OPEN_BROWSER=0` disables it explicitly, and `1` forces it. On a headless host, “open folder” actions fail with the path shown; browser uploads, server-side path imports, and network downloads still work.

### Compute nodes

The local node is built into the coordinator and needs no configuration. Remote nodes support two transports:

- **Direct**: the coordinator can reach the remote node's service URL. Use this on a LAN or when the service is exposed through port forwarding or an SSH tunnel.
- **Reverse**: the remote machine connects outbound to the coordinator. This works behind NAT, private networks, or firewalls where inbound connections are unavailable; the remote machine does not need an inbound port or `HOST=0.0.0.0`.

To add a direct node:

1. Run iGPU Draw on the remote machine and make it reachable from the coordinator; set `HOST=0.0.0.0` with firewall controls when needed, or forward its port through an SSH tunnel from the coordinator.
2. On the remote node, open Settings → Node Management and copy the local node service token.
3. On the coordinator, open Settings → Node Management, choose Direct, enter a name, base URL (for example `http://127.0.0.1:8766`), and the node service token, then use Test Connection and Save Node with the node enabled. The node service token authenticates only `/api/node/*` on the remote node; it is not a gateway token and cannot call `/v1`. It can be viewed and rotated on the remote node management page.

To add a reverse node:

1. On the coordinator's Settings → Node Management, choose Reverse, enter a name, and save. The UI generates and displays the coordinator address and link token.
2. On the remote machine, open the iGPU Draw web UI, sign in as an administrator, open Settings → Local Runtime → Local Reverse Connection, enter the coordinator address and link token, and save; the reverse link client reconnects immediately with the new settings.
3. The remote machine connects outbound to the coordinator, so the coordinator needs no inbound access to the remote machine. The coordinator listens on `127.0.0.1` by default, so for a reverse link it must listen on an address the remote machine can reach (for example `HOST=0.0.0.0` with firewall source restrictions), or sit behind a reachable reverse proxy, Tailscale/ZeroTier address, or other relay. Using `127.0.0.1` on the remote side only works when the coordinator and remote machine share that address through a local tunnel. If the coordinator is also behind NAT or a private network and the remote machine cannot reach it, reverse link alone is not enough: expose the coordinator on a public/VPS address, make it reachable through Tailscale/ZeroTier, or use another relay.
4. The link token can be copied from the node card's Connection Config panel at any time and viewed when editing the node; that panel lets you change the coordinator address to one reachable from the remote machine. If the token leaks or the pairing must change, choose Regenerate Link Token on the node card; the old token stops working immediately and the remote machine must enter the new token in Settings → Local Runtime → Local Reverse Connection.

After a refresh, runnable models available on or forwarded through the active node join the model picker under their underlying engine channel, with labels that distinguish the source node.

Remote node configuration and the last known node catalogs live in the coordinator's machine-level SQLite database. The admin node management API returns saved node service tokens and reverse link tokens so they can be copied from the node card and viewed in the edit form. The two token types authenticate direct and reverse transports separately, and rotation invalidates the old token immediately. Node execution uses a fixed account: the first enabled administrator on the node. That account determines the node's models, workflows, and directories, while generation results and gateway usage belong to the requesting coordinator account. Protect coordinator-to-node links with HTTPS, an SSH tunnel, or a trusted LAN.

### Active compute node

The topbar node switcher lists the local node and authorized remote nodes; the selection is stored per account. Admins can always reach every enabled node, while members need an explicit grant per node. Switching changes the model picker, generation and LoRA, result library, model files and imports, engines, directories, download manager, workflows, and LoRA management to the active node's data. The active node can also expose forwardable downstream models (see Node-level forwarding below). When the active node is remote, browser model uploads and LoRA imports are forwarded to that node. Switching is blocked with a notice while a job is running. The member grant controls live under the node management page.

Results always stay in the coordinator account and are tagged with the node that produced them; the library is filtered by the active node. When a node is offline, cached node data and catalogs remain visible, but its models are unavailable until the node reconnects.

Node management, online model configuration, AI assistant, and gateway remain coordinator-level. The gateway exposes routes only for the account's authorized nodes and online models; when `model` is omitted, the matching route on the active node is preferred, while an explicit `model` may target another authorized node. Online models and the assistant remain account configuration on the coordinator rather than being proxied through the active node.

### Node-level forwarding

Node A configures downstream node B in its own Settings → Node Management (direct or reverse), while the coordinator only adds A. When A's active node is local, A's node info lists its own runnable models together with runnable models from its downstream nodes; `forwardDepth` in node info is relative to A (0 for A-local, 1 for B via A, 2 for C via A→B). Forwarding depth is capped at 3, and cycles or mutual links remain bounded and finite. The coordinator catalog adds a wrapper layer for remote nodes, so a remote node's own models have catalog `forwardDepth` 1 and multi-hop models have 2 or more; the model picker marks only multi-hop models with `转发` (Forwarded), while node settings chips mark forwarded models relative to that node's node info. Remote models keep their underlying engine channel and labels include the source node.

Using a downstream model through A forwards generation jobs, progress and live preview, cancellation, and LoRA queries along A's node chain to the executing node; results stay in the coordinator account, belong to active node A, and keep the underlying channel. Gateway routes exposed through A also forward downstream.

Downstream node B must prepare its own inference engine, model weights, and LoRA files. When A's active node is still local, model, engine, directory, and proxy management on A applies to A, and node info lists A-local models plus forwardable downstream models; when A's active node is switched to B, node API and proxy operations follow B as described in Full operation forwarding below. When B is offline or disabled, its models disappear from A's forwarding list while A-local models remain available; if A's active node is B, A exposes no runnable models and operations fail cleanly.

#### Full operation forwarding

To let coordinator C use B through A so that A transparently acts like B on its node API:

1. On A, configure B as a remote node (direct or reverse) in Settings → Node Management.
2. Check the fixed node execution account on A's Node Management page, sign in to A as that account, and choose B in A's topbar switcher. The fixed account is the first enabled administrator on A for both direct and reverse transports.
3. Coordinator C only adds A and does not need to add B; select A as C's active node and use models through A.

When A's active node is B, A's `/api/node/info` exposes B's runnable models, hardware, and backend information. Whitelisted operations through A—model files and imports/uploads, engines, directories, downloads, workflows, LoRA management, status, unload, metrics, generation jobs with progress/preview/cancel, and LoRA lists—forward to B. Results still save under C's account with `nodeId` A and the underlying channel; gateway routes exposed through A also forward to B. A's CPU/GPU metrics reflect B while A's active node is B.

The forwarding depth limit is 3; A↔B cycles terminate at the depth limit with a depth error or finite result instead of hanging. If B is offline or disabled, A with active node B exposes no runnable models and operations fail cleanly. Node management, coordinator online-model configuration, the AI assistant, and global gateway configuration remain coordinator-level; node grants and gateway routes are evaluated per coordinator account.

### Install ComfyUI without a desktop

Use the official [ComfyCLI](https://github.com/Comfy-Org/comfy-cli) through an isolated `uv tool` installation:

```bash
uv tool install comfy-cli
```

The same command works on Windows PowerShell, macOS, and Linux; make sure `uv` and the ComfyCLI bin directory are on `PATH`. Install ComfyUI with the matching hardware flag:

```bash
# NVIDIA; RTX 50 series should use CUDA 13.0
comfy --skip-prompt install --nvidia --cuda-version 13.0 --fast-deps

# AMD Linux
comfy --skip-prompt install --amd --fast-deps

# Apple Silicon
comfy --skip-prompt install --m-series --fast-deps

# CPU
comfy --skip-prompt install --cpu --fast-deps
```

The default location is `~/comfy/ComfyUI` (`%USERPROFILE%\comfy\ComfyUI` on Windows), which the workbench detects automatically together with the recent workspace in the ComfyCLI configuration; choose another location in the engine panel. Background launch and inspection:

```bash
comfy launch --background --listen 127.0.0.1 --port 8188
comfy system-stats
comfy logs
comfy stop
```

ComfyCLI creates a `.venv` inside the ComfyUI directory, which the workbench uses when it starts ComfyUI. ComfyCLI currently offers NVIDIA, AMD, Apple Silicon, and CPU install flags; Intel XPU still needs ComfyUI's official XPU PyTorch setup.

### Distribution

```bash
npm run build:portable   # portable package for the current system with Node.js
npm run build:slim       # smaller package for the current system; requires Node.js 24+
node tools/build-dist.mjs --target linux --slim
node tools/build-dist.mjs --target darwin --slim
```

Windows outputs a ZIP; Linux and macOS output `.tar.gz`; both include a SHA-256 file. The target defaults to the current system. Cross-platform builds use `--target` and require `--slim`. The portable launcher uses its bundled `node` or `node.exe` and local `models/`, `engines/`, and `data/` directories; other locations can be configured in Settings. Model weights, engine runtimes, data, and download caches are excluded. The Linux package contains the workbench and engine integrations; each engine runtime is still installed on demand from its official release.

On Linux and macOS, extract the package and run `chmod +x start.sh && ./start.sh`.

See [docs/distribution.md](docs/distribution.md) for installer, single-executable, signing, and auto-update tradeoffs.

First run:

1. Open the Models tab and import a local model or download one from a model site.
2. Check the model root and category. The default workbench root is a sibling `models` directory.
3. Open the Engines panel and confirm the target backend is installed.
4. Select a model at the top, enter a prompt, and generate. The model loads on demand.
5. Use the All / SFW / NSFW result filter, or enter the private space.

### Model layout

Default workbench model root (relative to the repository root):

```text
../models
```

Source runs (`./start.sh` or `node server/index.mjs`) default to `models` next to the repository; a distribution package defaults to its bundled `models`. Administrators manage model and LoRA roots in Settings → Model Directories: the first root receives downloads and installs, and later roots are scanned in order. Save to apply immediately and refresh the resource indexes; Reset returns to the built-in paths. Engines and data default to `engines` and `data` inside the project or package: configure the engine root in Settings → Local Runtime, while the data directory remains a startup setting through `IGPU_DRAW_DATA`. Directory convention:

```text
models/
├─ checkpoints/
├─ diffusion_models/
├─ text_encoders/
├─ vae/
├─ upscale_models/
├─ controlnet/
├─ openvino/               # OpenVINO IR 模型目录
└─ loras/
```

ComfyUI uses its own `models` directory. The workbench discovers the ComfyUI installation per platform and also reads additional paths from `extra_model_paths.yaml`; both `base_path` and category paths accept `~/` and paths relative to the ComfyUI installation. Symlinked directories are followed and dot-directories are skipped. Model downloads can target either the workbench root or the ComfyUI root.

“Open directory” in the model tab and download manager uses the system command: `explorer.exe` on Windows, `open` on macOS, and `xdg-open` on Linux. If the command is missing or fails to launch, the UI shows the error and target path instead of crashing; Linux needs `xdg-utils` for `xdg-open`.

LoRA roots default to `loras/` under each model root (default `../models/loras`); administrators manage additional LoRA roots in Settings → Model Directories. The first receives local imports and Civitai downloads, while the others are scanned and usable for generation. Extra roots use an `@<index>/` prefix in file identifiers. stable-diffusion.cpp scans `loras` under each model root; when a LoRA root is a `loras` directory outside the model roots, its parent directory is added to that channel's model search roots. Civitai downloads go to `loras/civitai/<base-model>/` under the primary root. Local import accepts absolute paths and `~/`, including spaces, Unicode, and symlinked sources. Site filenames are sanitized uniformly (path separators, control characters, Windows reserved names, UTF-8 length limit), so Linux does not fail on long names or characters such as `:`. Name matching follows the platform: Windows and macOS are case-insensitive by default, Linux is case-sensitive. When ComfyUI does not already map the workbench LoRA directory through `extra_model_paths.yaml`, the workbench creates `models/loras/igpu-draw` as a symlink (Linux/macOS) or directory junction (Windows); an existing correct link is reused and a conflicting one raises a clear error instead of being overwritten.

ComfyUI needs a PyTorch build for the installed GPU: CUDA for NVIDIA, ROCm for AMD, XPU for Intel, and Metal on macOS. When launching ComfyUI, the workbench reads `torch.version.cuda`, `torch.version.hip`, `torch.xpu`, and `torch.backends.mps` and builds its arguments for the detected backend; override the backend and launch options in Settings → Local Runtime → ComfyUI.

OpenVINO GenAI is the dedicated Intel channel. The engine panel creates an `engines/openvino` virtual environment with the Python configured in Settings → Local Runtime → OpenVINO and installs `openvino-genai`; use a Python version supported by OpenVINO (for example 3.10–3.13), or specify an existing environment path in the engine panel.

OpenVINO GenAI image generation covers Stable Diffusion 1.x / 2.x, LCM, SDXL, Stable Diffusion Inpainting, Stable Diffusion 3 / 3.5, FLUX.1, FLUX.2 Klein, Qwen-Image, Qwen-Image-2.1, and Z-Image. Model management provides official pre-converted weights and can convert Hugging Face Diffusers models online.

Official pre-converted models download directly through the unified download manager:

- Stable Diffusion 1.5
- LCM Dreamshaper v7
- Stable Diffusion XL Base 1.0
- DreamShaper 8 Inpainting
- Juggernaut XL v9
- FLUX.1 schnell
- FLUX.2 Klein 4B

Each model provides its available FP16, INT8, or INT4 variants. DreamShaper 8 Inpainting enables the inpainting mode; the others support text-to-image and image-to-image. FLUX.1 schnell is large: the FP16 variant exceeds 30 GB, so prefer INT8 or INT4.

The remaining architectures appear as “Convert and install” and use the bundled `genai-cli` to produce OpenVINO IR:

- Stable Diffusion 2.1
- Stable Diffusion 3.5 Medium
- Stable Diffusion XL Inpainting
- Qwen Image
- Qwen Image 2.1
- Z-Image
- Z-Image Turbo

The “Convert OpenVINO model” form under Import & Install accepts any `owner/name` Hugging Face Diffusers model, output directory, conversion task, and FP16 / INT8 / INT4 precision. Conversion jobs use the same download manager.

Locally converted models can also be installed with `optimum-cli`:

```bash
pip install "optimum[openvino]"
optimum-cli export openvino --model stabilityai/stable-diffusion-xl-base-1.0 \
  --task stable-diffusion --weight-format fp16 models/openvino/sdxl-base
```

Place the converted directory at `models/openvino/<name>`; it is discovered automatically as an OpenVINO runtime. Settings → Local Runtime → OpenVINO selects `GPU` (default), `NPU`, `CPU`, or `AUTO`; NPU favors fixed, smaller resolutions.

`tools/setup_models.py` creates hard links from the Hugging Face cache according to this layout. The default cache is `.cache/huggingface/hub` under the user profile; use `--models` and `--cache` to choose other directories.

### Inference engines

| Engine | Default port | Notes |
|---|---:|---|
| OpenVINO GenAI | 11284 | Native Intel GPU / NPU inference; loads OpenVINO IR model directories; Python venv on Linux |
| stable-diffusion.cpp | 1235 | Starts on demand; local-weight inference, Vulkan on Windows and Vulkan / ROCm / CPU on Linux |
| TheNoise | 8002 | AMD ROCm / NVIDIA CUDA instruction-style editing; the official Windows or Linux bundle is selected for the GPU |
| ComfyUI | 8188 | Node workflows; uses CUDA, ROCm, XPU, or Metal according to the installed PyTorch build |
| VigenFlow | 11283 | AMD NPU acceleration; FLUX.2 Klein 4B uses this channel; Ubuntu XDNA2 bundle on Linux |
| Ryzen AI | on demand | Official AMD GenAI-SD; no persistent port; starts per generation and releases the NPU; Windows only |

Linux runtime dependencies:

- stable-diffusion.cpp: Ubuntu 24.04-class glibc, system `libvulkan.so.1` and a GPU ICD; choose the Vulkan, ROCm, or CPU build in Settings → Local Runtime → stable-diffusion.cpp.
- TheNoise: `libgomp1`, `libatomic1`, and the amdgpu driver; CUDA bundles also need the NVIDIA driver, and large bundles are split into parts.
- VigenFlow: Ubuntu 24.04 x86_64, AMD XDNA2 NPU, and XRT 2.21+; system packages `libboost-program-options1.83.0`, `libpng16-16t64`, `libjpeg-turbo8`, `libssl3t64`, `libgomp1`, `libstdc++6`, `zlib1g`, `libuuid1`, `curl`, and `ca-certificates`; ffmpeg is needed for video models.
- OpenVINO GenAI: Intel GPU / NPU drivers and a Python 3 venv.
- Engine installation: extracting Linux ZIPs needs `unzip`, with a `python3 -m zipfile` fallback; TheNoise tar.gz bundles need `tar`.

### Hardware support

| Platform | Recommended channels | Other channels |
|---|---|---|
| NVIDIA | ComfyUI (CUDA), TheNoise (CUDA) | stable-diffusion.cpp (Vulkan) |
| AMD | VigenFlow / Ryzen AI (NPU), TheNoise (ROCm) | ComfyUI (ROCm), stable-diffusion.cpp (Vulkan) |
| Intel | OpenVINO GenAI (GPU/NPU), ComfyUI (XPU) | stable-diffusion.cpp (Vulkan) |
| Apple | ComfyUI (Metal) | Browser UI, model and LoRA management |

When no vendor is detected or configured in Settings → Local Runtime → Hardware Override, the workbench selects the default channel from the hardware probe and the actual ComfyUI PyTorch backend. Incompatible engines show as “hardware mismatch” and expose no install or start action. Windows supports every engine; Linux supports ComfyUI, OpenVINO, stable-diffusion.cpp, TheNoise, and VigenFlow; macOS supports the ComfyUI channel only; Ryzen AI is Windows-only.

Engines live under `engines/<id>` by default. VigenFlow's package lives in `engines/vigenflow/runtime`, and its weight root is `engines/vigenflow/all_model_weights`. Configure the engine root in Settings → Local Runtime and individual engine paths in the engine panel; both are stored in SQLite machine settings.

### Configuration

Runtime options are stored in SQLite and managed through Settings, without environment variables:

- Directories: model and LoRA root lists, ordering, and reset.
 - Local Runtime: self-registration, local reverse connection address and token, engine root, Ryzen AI models directory, model cache directory, download concurrency, Civitai host, Hugging Face endpoint, mirror, and token, GitHub mirror prefixes, ComfyUI backend and launch options, OpenVINO device and Python command, stable-diffusion.cpp build and cache options, TheNoise target, and hardware vendor/name overrides.
- Assistant search services and Web Search: per-account provider addresses, toggles, and API keys.
 - Node Management: direct node service tokens, reverse link tokens, member grants, and the node execution account.
- Engine panel: installation paths for individual engines.

Only startup settings are read from the environment, optionally from a project-root `.env` copied from `.env.example` (excluded from version control):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8765` | HTTP port |
| `HOST` | `127.0.0.1` | Listen address; set `0.0.0.0` for LAN access |
| `IGPU_DRAW_DATA` | `./data` | Unified data directory: SQLite, results, temporary files, and recipe cache |
| `IGPU_DRAW_OPEN_BROWSER` | `auto` | Whether launch scripts open the browser: `0`, `1`, or `auto` |

TheNoise installation reads the GPU identity (on Linux it prefers the KFD topology's gfx target) and selects the matching Windows or Linux portable bundle from [lemonade-sdk/thenoise](https://github.com/lemonade-sdk/thenoise/releases): CUDA for NVIDIA and the matching gfx bundle for AMD. When detection is not possible, enter the target in Settings → Local Runtime → TheNoise. Bundles larger than about 1.9 GB are downloaded in parts, verified, and joined before extraction.

### Project layout

```text
.
├─ public/                 # Browser application
│  ├─ scripts/             # Page modules
│  └─ styles/              # Base and component styles
├─ server/                 # Node.js server
│  ├─ api/                 # Domain HTTP routes
│  ├─ core/                # HTTP, paths, auth, and SQLite
│  ├─ backends/            # Inference adapters
│  ├─ downloads/           # Queue and file transfer
│  ├─ engines/             # Registry, installer, processes, weights
│  ├─ gateway/             # External gateway, routes, upstream protocols
│  ├─ nodes/               # Node registry, providers, remote client
│  ├─ models/              # Roots, inventory, install, import
│  ├─ workflows/           # ComfyUI API workflows
│  └─ ...
├─ data/                   # Runtime data: SQLite, results, and caches
├─ tools/setup_models.py   # Link models into the expected layout
├─ tools/build-dist.mjs    # Cross-platform distribution build
├─ package.json            # Version and scripts; no third-party dependencies
├─ start.cmd               # Windows launcher
├─ start.sh                # Linux / macOS launcher
└─ README.md
```

`engines/`, `data/`, and `tunableop_results*.csv` are local runtime data and are excluded from version control.

Accounts, per-account active compute nodes, sessions, online models, node grants, node service tokens, remote node configuration and last known node catalogs, gateway tokens and route statistics, web search, runtime settings, custom models, user workflows, result metadata, download history, LoRA metadata, and the model/LoRA file index share `data/igpu-draw.sqlite`, backed by Node's built-in SQLite. Passwords are stored as salted scrypt hashes; login sessions keep only SHA-256 digests, with random tokens in cookies. First launch sets the first account password. Civitai models are grouped by category and base model under `models/<category>/civitai/<base-model>/`, while LoRAs live under `models/loras/civitai/<base-model>/`. Generated images and videos live under `data/results/users/<account>/<year>/<month>/<day>/<result-id>/`, and external recipes and Ryzen AI weights also live under `data/`. Set `IGPU_DRAW_DATA` to change the data directory; `data/` is excluded from version control. Self-registration is enabled by default and can be disabled in Runtime Settings; the local node is synthesized by the coordinator, admin node views return saved direct-node tokens and reverse link tokens for copy/view management, and reverse link tokens can be regenerated. The server continues to listen only on the loopback address.

### Core API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/auth/me` | Current login state and account |
| POST | `/api/auth/setup` | Set the first account password on first launch |
| POST | `/api/auth/login` | Log in |
| POST | `/api/auth/register` | Register an account |
| POST | `/api/auth/logout` | Log out |
| GET | `/api/catalog` | Presets and channel capabilities |
| GET | `/api/status` | Backend state and loaded models |
| GET | `/api/models` | Model inventory and dependency state |
| GET | `/api/models/comfyui` | ComfyUI Manager catalog, workflow template dependencies, Nunchaku official models, and download state |
| GET | `/api/models/comfyui/companions` | Match CLIP, VAE, LoRA, and default sampling values from workflow template metadata |
| POST | `/api/models/comfyui/install` | Install a ComfyUI catalog or workflow template dependency (admin) |
| GET | `/api/models/comfyui/extensions` | ComfyUI acceleration extensions, compatibility, install state, SageAttention state, and model targets |
| POST | `/api/models/comfyui/extensions/install` | Install a ComfyUI acceleration extension by id (admin) |
| POST | `/api/models/comfyui/extensions/attention` | Enable or disable SageAttention in one action (admin; restarts ComfyUI when needed) |
| POST | `/api/models/comfyui/extensions/model` | Create an accelerated model or build a TensorRT engine and create the model (admin) |
| GET | `/api/models/files` | Paginated, searchable model files by root |
| GET | `/api/models/ryzenai` | Ryzen AI official weight cache status |
| POST | `/api/models/ryzenai/install` | Download, resume, or verify official weights |
| POST | `/api/models/ryzenai/cancel` | Cancel a Ryzen AI weight download |
| POST | `/api/models/ryzenai/open` | Open a Ryzen AI weight directory |
| POST | `/api/models/ryzenai/delete` | Delete a Ryzen AI weight cache |
| GET | `/api/online-models` | Online providers, models, and capability summary |
| POST | `/api/online-models/save` | Save the complete provider and model configuration |
| POST | `/api/online/generate` | Generate text, images, or video with an online model |
| GET | `/api/gateway` | Gateway state, automatic routes, tokens, and statistics |
| POST | `/api/gateway/key` | Create a gateway token |
| POST | `/api/gateway/key/delete` | Revoke a gateway token |
| POST | `/api/gateway/key/rotate` | Regenerate a gateway token |
| GET | `/api/nodes` | Compute node list and state (admin) |
| GET | `/api/nodes/available` | Compute nodes available to the current account and the active selection |
| POST | `/api/nodes/active` | Set the active compute node for the current account |
| POST | `/api/nodes/save` | Add or save a compute node (admin) |
| POST | `/api/nodes/delete` | Delete a compute node (admin) |
| POST | `/api/nodes/refresh` | Refresh one or all compute nodes (admin) |
| POST | `/api/nodes/test` | Test a compute node connection and node service token (admin) |
| GET | `/api/nodes/service-token` | Read the local node service token and fixed execution account (admin) |
| POST | `/api/nodes/service-token` | Rotate the local node service token (admin) |
| POST | `/api/nodes/grants` | Set member grants for a compute node (admin) |
| POST | `/api/nodes/link-token` | Regenerate a reverse link token (admin) |
| GET | `/api/workflows` | Workflow list (metadata, validation, and usage), generic scaffolds, metadata options, and model template views |
| GET | `/api/workflows/scaffolds` | Generic checkpoint / component starter scaffolds plus channel and mode options |
| GET | `/api/workflows/templates` | Model template list (ComfyUI workflow templates, channel presets, and my workflows) |
| GET | `/api/workflows/templates/:id` | Inspect one template |
| POST | `/api/workflows/templates/apply` | Resolve a template action into preset parameters, a custom-model draft, or a user-workflow draft |
| GET | `/api/workflows/:name` | Inspect a workflow (metadata, bindings, validation analysis, and usage) |
| POST | `/api/workflows/validate` | Validate and analyze API-format workflow JSON, bindings, and metadata |
| POST | `/api/workflows/create` | Create a workflow from a scaffold, source copy, or API JSON (admin) |
| POST | `/api/workflows/update` | Update workflow metadata, meta, or the node graph (admin) |
| POST | `/api/workflows/rename` | Rename a workflow and update referencing custom models (admin) |
| POST | `/api/workflows/import` | Import or replace an API-format workflow (admin) |
| POST | `/api/workflows/copy` | Copy a built-in or user workflow to a user workflow (admin) |
| POST | `/api/workflows/delete` | Delete an unused user workflow (admin) |
| POST | `/api/models/attach` | Attach an installed model file as a runtime |
| POST | `/api/loras/import` | Import a LoRA file from a local path |
| POST | `/api/loras/import-upload` | Import a LoRA file from a browser upload |
| GET | `/api/loras?preset=<preset-id>` | Read the LoRA list for a model preset on its node |
| POST | `/api/generate` | Create a generation job |
| POST | `/api/load` | Load a model |
| POST | `/api/unload` | Unload models |
| GET | `/api/job/:id` | Job progress, preview, and result |
| POST | `/api/cancel/:id` | Cancel a job |
| GET | `/api/results?content=all\|sfw\|nsfw` | Query generated results |
| GET | `/api/downloads` | Download queue |
| GET | `/api/engines` | Engine, install, version, and weight state |
| GET | `/api/engines/versions` | Check latest engine releases |
| GET | `/api/runtime` | Runtime settings (admin) |
| POST | `/api/runtime/save` | Save runtime settings and restart the local reverse link (admin) |
| POST | `/api/runtime/reset` | Restore default runtime settings (admin) |
| GET | `/metrics` | Memory, CPU, and GPU metrics |
| GET | `/api/node/info` | Node info with active node and local/forwarded runnable presets (node service token) |
| POST | `/api/node/jobs` | Create a generation job on the node (node service token) |
| GET | `/api/node/jobs/:id` | Query node job progress, preview, and result (node service token) |
| POST | `/api/node/jobs/:id/cancel` | Cancel a node job (node service token) |
| GET | `/api/node/loras` | Query a node model's LoRA list (node service token) |
| POST | `/api/node-link/poll` | Reverse node client polls coordinator requests (bearer link token) |
| POST | `/api/node-link/reply` | Reverse node client posts responses (bearer link token) |

`/api/nodes*` contains the session-authenticated admin management endpoints (`/api/nodes/available` and `/api/nodes/active` are available to all signed-in accounts); `/api/node/*` is the node API used by the coordinator for direct nodes and requires `Authorization: Bearer <node-gateway-token>`; `/api/node-link/*` is called outbound by reverse node clients and requires `Authorization: Bearer <link-token>`.

When the active node is remote, `/api/status`, `/api/models*`, `/api/engines*`, `/api/directories*`, `/api/downloads*`, `/api/workflows*`, and the `/api/loras/manage`, `/api/loras/import*`, `/api/loras/delete`, `/api/loras/site/*`, and `/api/loras/vigenflow/*` management operations are proxied to that node. `/api/catalog` returns only the active node's presets; `/api/loras?preset=`, generation jobs, and results remain coordinator routes scoped to the active node; `/api/results` and result clearing are filtered by the active node; `/metrics` returns active-node metrics. Online-model endpoints remain coordinator routes and are not proxied to the node.

`GET /api/node/info` accepts a `refreshDepth` query parameter and returns runnable presets from the node and its downstream nodes (including `forwardDepth`), following the node's own active node: with a local active node it returns local models plus forwardable downstream models; with B active it exposes B's models, hardware, and backend information.

Node API/proxy and whitelisted operations also follow the node's active node: with a local active node they apply to that node itself; with B active, model files/imports/uploads, engines, directories, downloads, workflows, LoRA management, status, unload, metrics, generation jobs with progress/preview/cancel, and LoRA lists forward to B. The forwarding depth limit is 3, cycles terminate with a depth error or finite result, and operations fail cleanly when B is offline or disabled. Node management, coordinator online models, the AI assistant, and global gateway configuration remain coordinator-level.

Online generation follows OpenAI-compatible conventions: OpenAI providers use `/chat/completions` for text, `/images/generations` and `/images/edits` for images, and `/videos/generations` with a fallback to the `/videos` job API and `/videos/:id/content` for video. Anthropic uses its Messages API, and Gemini uses `generateContent` plus streaming `streamGenerateContent`. Video generation can take a while.

### Gateway API

The gateway is always enabled; manage tokens, global administrator route switches, and per-account route switches in the Gateway settings section. A route is active only when its global and personal switches are both enabled; a disabled route is omitted from `/v1/models` and does not participate in request resolution or automatic fallback. Every configured online model and every runnable preset on authorized compute nodes appears in `/v1/models` automatically; there are no routes to maintain. Node routes use `node/<node-id>/<channel>/<model-name>`, with `local` as the node id for the local node; online identifiers remain `online/<provider>/<model-name>`. The `model` field must use these automatic identifiers; when omitted, an image request prefers the matching route on the active node, then local and other authorized nodes, and a text request prefers an online model. Gateway statistics are aggregated per account and per node. Node-backed image generation accepts a `loras` array whose items may contain `file` (LoRA relative path), `weight` (-2 to 2), `label`, and `trigger`; online models reject LoRA. The gateway listens on the local service only, and external clients must send a token. Tokens are stored in the local database and can be viewed, copied, or regenerated at any time.

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/models` | Automatic routes, capabilities, and LoRA limits |
| POST | `/v1/chat/completions` | Text chat with streaming, reasoning, and tool calls |
| POST | `/v1/images/generations` | Text-to-image, returning `b64_json` or a key-protected media URL |
| POST | `/v1/images/edits` | Multipart image editing |
| POST | `/v1/videos/generations` | Text-to-video or image-to-video |
| GET | `/v1/media/:result/image/:index` | Read a generated image |
| GET | `/v1/media/:result/video/:index` | Read a generated video |

The MCP Streamable HTTP endpoint is `/mcp` and requires `Authorization: Bearer <gateway-token>`.

```bash
curl http://127.0.0.1:8765/v1/chat/completions \
  -H "Authorization: Bearer igpu_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"online/<provider>/<model-name>","messages":[{"role":"user","content":"Hello"}]}'
```

See `server/api/` for the `/api` route table and `server/gateway/` for the external gateway.

### MCP service

- Endpoint: `POST /mcp`, authenticated with `Authorization: Bearer <gateway-token>`.
- Transport: MCP Streamable HTTP over JSON-RPC 2.0; the initialize response returns `Mcp-Session-Id`.
- Tools: `list_models`, `chat`, `generate_image`, `edit_image`, `generate_video`, `list_results`, `get_result`, `list_loras`.
- `generate_image` and `edit_image` accept `loras`; images are returned as MCP image content and videos as MCP resources.
- MCP calls count toward gateway route statistics and usage.
- stdio bridge:
  ```bash
  node server/mcp/stdio.mjs --token igpu_...
  ```
  It forwards to `http://127.0.0.1:8765/mcp` by default; pass `--url` to use another address.
- Client configuration example:
  ```json
  {
    "mcpServers": {
      "igpu-draw": {
        "type": "http",
        "url": "http://127.0.0.1:8765/mcp",
        "headers": { "Authorization": "Bearer igpu_..." }
      }
    }
  }
  ```

### Security

- The server binds to `127.0.0.1` by default. Set `HOST=0.0.0.0` to allow LAN access. Sessions are stored server-side and all API requests are scoped to the authenticated account; `/v1` and `/mcp` require gateway Bearer tokens. LAN access still uses HTTP, so passwords and tokens travel in plaintext; use a trusted network or place the service behind a TLS reverse proxy.
- Civitai API keys stay in the current browser session and are not written to model directories or the database.
- MCP uses the gateway Bearer token and adds no anonymous entry point.
- Online provider endpoints and API keys, web search toggles, endpoints, and keys, gateway tokens, node grants, node service tokens, compute node configuration and cached node info, and route statistics live in the SQLite database. Account gateway tokens can be viewed at any time; node service tokens and reverse link tokens are returned by the admin node management API for copying on the node card and viewing in the edit form. Rotating a node service token disconnects coordinators still using the old token; rotating a reverse link token invalidates the old link immediately. Generated results and LoRA files remain on the filesystem. The database is not encrypted and relies on local file permissions; `data/` is excluded from version control.
- The AI drawing assistant stores only the selected assistant model, image model, prompt style, drawing execution mode, networking toggle, and local file read toggle in browser local storage; provider endpoints and API keys are managed by the online model and web search configurations. Web tools reject localhost and private network targets, and treat fetched pages as untrusted data. Local file reads can access any local path the server process can read without directory configuration, and file contents are treated as untrusted data.
- The private space uses a browser-local PIN check. Result files remain on disk; it is not disk encryption.
- Generated images may contain NSFW content. Confirm where they are stored, displayed, and distributed.
