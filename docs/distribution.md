# 分发与构建

项目没有第三方 Node.js 依赖，分发包只包含工作台代码、静态资源与启动脚本。模型权重、推理引擎运行时、`config`、`results`、`.tmp` 和下载缓存都不进入分发包。

## 构建命令

```bash
npm run build:portable
```

生成带 `node.exe` 的 Windows x64 便携包，目标机器不需要安装 Node.js。

```bash
npm run build:slim
```

生成精简包，目标机器必须有 Node.js 20 或更新版本。

默认输出到 `dist/`：

```text
dist/
├─ igpu-draw-<version>-windows-x64/
├─ igpu-draw-<version>-windows-x64.zip
├─ igpu-draw-<version>-windows-x64.zip.sha256
├─ igpu-draw-<version>-windows-x64-slim/
└─ igpu-draw-<version>-windows-x64-slim.zip
```

版本号来自 `package.json`，也可以在构建时覆盖：

```bash
node tools/build-dist.mjs --with-node --version 0.2.0
```

## 便携包行为

- `start.cmd` 使用包内的 `node.exe`，自动打开 `http://127.0.0.1:8765`。
- 默认使用包内目录：`models/`、`engines/`、`config/`、`results/`。
- 已经在环境变量中设置的 `MODEL_DIR`、`IGPU_DRAW_ENGINES`、`IGPU_DRAW_RESULTS`、`IGPU_DRAW_CONFIG` 优先，不会被启动脚本覆盖。
- 模型和引擎按需下载或安装，不塞进压缩包。
- 便携包附带 Node.js 的许可证文件。

## 发布流程

`.github/workflows/release.yml` 在标签 `v*` 或手动触发时构建 Windows 分发包：

1. 使用 GitHub Actions 的 Windows runner；
2. 生成便携版和精简版；
3. 上传 ZIP 与 SHA-256 到 Actions artifact；
4. 标签构建时同时创建 GitHub Release 并附上文件。

## 分发方案取舍

- **便携 ZIP（推荐）**：解压即用，适合大多数 Windows 用户；体积主要来自约 100 MB 的 Node.js 运行时。
- **精简 ZIP**：体积小，适合已经安装 Node.js 的开发者和服务器。
- **安装器（Inno Setup / WiX）**：可以在此 ZIP 基础上增加开始菜单、卸载和文件关联，但会引入外部构建工具，当前不默认生成。
- **单文件可执行程序（Node SEA）**：需要把静态资源和工作流一并嵌入或释放，构建与调试成本明显更高，当前不采用。
- **自动更新**：需要签名、版本源和回滚策略，建议先稳定便携 ZIP，再单独设计。

Windows SmartScreen 会拦截未签名的可执行文件；正式发布前应使用代码签名证书。
