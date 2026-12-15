# 分发与构建

项目没有第三方 Node.js 依赖，分发包只包含工作台代码、静态资源与启动脚本。模型权重、推理引擎运行时、`data/`（SQLite、生成结果与临时文件）和下载缓存都不进入分发包。

## 构建命令

```bash
npm run build:portable   # 当前系统，附带 Node.js
npm run build:slim       # 当前系统，要求 Node.js 24+
```

Windows 生成带 `node.exe` 的 ZIP；Linux 和 macOS 生成带 `node` 的 `.tar.gz`。精简包不附带 Node.js。

跨平台构建必须使用 `--slim`，因为构建机只能提供当前系统的 Node.js 可执行文件：

```bash
node tools/build-dist.mjs --target linux --slim
node tools/build-dist.mjs --target darwin --slim
```

默认输出到 `dist/`：

```text
dist/
├─ igpu-draw-<version>-windows-x64/
├─ igpu-draw-<version>-windows-x64.zip
├─ igpu-draw-<version>-windows-x64.zip.sha256
├─ igpu-draw-<version>-linux-x64-slim/
├─ igpu-draw-<version>-linux-x64-slim.tar.gz
└─ igpu-draw-<version>-linux-x64-slim.tar.gz.sha256
```

版本号来自 `package.json`，也可以在构建时覆盖：

```bash
node tools/build-dist.mjs --with-node --version 0.2.0
```

## 便携包行为

- Windows 的 `start.cmd` 使用包内的 `node.exe`；Linux 和 macOS 的 `start.sh` 使用包内的 `node`。
- 启动脚本在图形会话中自动打开 `http://127.0.0.1:8765`；无 `DISPLAY`/`WAYLAND_DISPLAY` 的服务器不尝试打开浏览器，并打印访问地址。可在 `.env` 中设置 `IGPU_DRAW_OPEN_BROWSER=0` 关闭或 `1` 强制。
- 默认使用包内目录：`models/`、`engines/`、`data/`；数据库、生成结果与临时文件统一放在 `data/` 下。
- 启动脚本不再设置模型、引擎或数据目录；默认使用包内目录，模型与 LoRA 目录、引擎根目录和其他运行参数在设置中心配置；`IGPU_DRAW_DATA`、`HOST` 与 `PORT` 仍是启动阶段配置。
- 模型和引擎按需下载或安装，不塞进压缩包。
- 便携包附带 Node.js 的许可证文件。
- Linux 和 macOS 解压后执行 `chmod +x start.sh && ./start.sh`。
- Linux 桌面环境需要 `xdg-utils`（提供 `xdg-open`）才能在模型页或下载管理器中打开目录；缺失时界面会显示目标路径，服务不受影响。
- Linux 与 macOS 上，ComfyUI 未配置 LoRA 额外路径时，工作台会为每个 LoRA 目录在 ComfyUI 的 `models/loras` 下建立 `igpu-draw`、`igpu-draw-1` 等符号链接；需要对该目录有写权限。

## 平台范围

Windows 分发支持全部推理引擎。Linux 分发包含 Node.js 服务、浏览器界面，以及 ComfyUI、OpenVINO GenAI、stable-diffusion.cpp（Vulkan / ROCm / CPU）、TheNoise（CUDA / ROCm）与 VigenFlow（Ubuntu XDNA2 NPU）的接入；这些引擎运行时不在压缩包内，仍需从官方发行版按需安装。macOS 分发仅包含 Node.js 服务、浏览器界面和 ComfyUI 通道；OpenVINO 与 Linux 专用引擎不提供 macOS 运行时。Ryzen AI 仅支持 Windows 官方安装。

Linux 引擎的系统依赖：

- stable-diffusion.cpp：Ubuntu 24.04 级 glibc、系统 `libvulkan.so.1` 与 GPU ICD；在「运行设置 → stable-diffusion.cpp」选择 Vulkan、ROCm 或 CPU 构建。
- TheNoise：`libgomp1`、`libatomic1` 与 amdgpu 驱动；CUDA 包另需 NVIDIA 驱动；识别不到 gfx 目标时在「运行设置 → TheNoise」填写目标架构。
- VigenFlow：Ubuntu 24.04 x86_64、AMD XDNA2 NPU、XRT 2.21+；系统库 `libboost-program-options1.83.0`、`libpng16-16t64`、`libjpeg-turbo8`、`libssl3t64`、`libgomp1`、`libstdc++6`、`zlib1g`、`libuuid1`、`curl`、`ca-certificates`；视频模型另需 ffmpeg。
- OpenVINO GenAI：Intel GPU / NPU 驱动与 Python 3 venv。
- 引擎安装：Linux 解压 ZIP 需要 `unzip`，缺失时回退 `python3 -m zipfile`；TheNoise 的 tar.gz 需要 `tar`。

引擎默认安装到 `engines/<id>`；VigenFlow 程序包在 `engines/vigenflow/runtime`，权重根在 `engines/vigenflow/all_model_weights`。

ComfyUI 不随分发包携带。无图形会话的服务器可以先用 `uv tool install comfy-cli`，再按显卡执行 `comfy --skip-prompt install --nvidia|--amd|--m-series|--cpu --fast-deps`；默认安装位置 `~/comfy/ComfyUI` 会被工作台自动发现，也可以在引擎面板中指定其他目录。ComfyCLI 需要单独安装，不进入工作台的依赖。

## 发布流程

`.github/workflows/release.yml` 在标签 `v*` 或手动触发时构建三个平台的分发包：

1. Windows runner 生成 Windows 便携版与精简版，Linux 与 macOS runner 生成对应的精简包；
2. 每个 runner 上传自己的压缩包与 SHA-256；
3. 发布任务汇总全部产物；
4. 标签构建时创建 GitHub Release 并附上全部文件。

Linux 与 macOS 也可以按源码运行，或用 `--target` 在本机构建其他平台的精简包。

## 分发方案取舍

- **便携包（推荐）**：Windows 为 ZIP，Linux 与 macOS 为 tar.gz；解压即用，体积主要来自 Node.js 运行时。
- **精简包**：体积小，适合已经安装 Node.js 的开发者和服务器。
- **安装器（Inno Setup / WiX）**：可以在此 ZIP 基础上增加开始菜单、卸载和文件关联，但会引入外部构建工具，当前不默认生成。
- **单文件可执行程序（Node SEA）**：需要把静态资源和工作流一并嵌入或释放，构建与调试成本明显更高，当前不采用。
- **自动更新**：需要签名、版本源和回滚策略，建议先稳定便携包，再单独设计。

Windows SmartScreen 会拦截未签名的可执行文件；正式发布前应使用代码签名证书。
