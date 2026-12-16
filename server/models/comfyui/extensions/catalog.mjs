// ComfyUI 加速扩展目录：纯数据声明，不读取文件系统或发起网络请求。
//
// 每条扩展声明仓库、分支、安装目标目录、适用平台与后端，以及是否需要
// 系统前提依赖；状态检查与安装流程只按这里的定义工作。

export const EXTENSIONS = [
  {
    id: "nunchaku",
    label: "Nunchaku 量化加速",
    description: "Nunchaku SVDQuant 4-bit 量化加速；安装适配当前 CUDA 或 ROCm 后端的插件与运行时。",
    note: "NVIDIA 使用官方 ComfyUI-nunchaku 与匹配 wheel；AMD ROCm 使用社区 ComfyUI-nunchaku-rocm 与 nunchaku-rocm。安装需要管理员与网络，完成后重启 ComfyUI。",
    kind: "plugin",
    installable: true,
    adapter: "nunchaku",
    backends: ["cuda", "rocm"],
    platforms: ["win32", "linux"],
    requirements: false,
  },
  {
    id: "tensorrt",
    label: "TensorRT 推理加速",
    description: "NVIDIA TensorRT 加速节点，为 ComfyUI 提供 TensorRT 引擎加载与执行节点。",
    note: "仅支持 Windows 与 Linux 的 NVIDIA CUDA 后端；安装后仍需在 ComfyUI 工作流中为每个模型单独构建 TensorRT 引擎。",
    kind: "plugin",
    installable: true,
    repository: "https://github.com/comfyanonymous/ComfyUI_TensorRT",
    branch: "master",
    target: "ComfyUI_TensorRT",
    marker: "__init__.py",
    backends: ["cuda"],
    platforms: ["win32", "linux"],
    requirements: true,
  },
  {
    id: "rocm-ninodes",
    label: "ROCm Ninodes 节点",
    description: "面向 AMD ROCm 的 ComfyUI 加速节点集合。",
    note: "仅支持 Windows 与 Linux 的 AMD ROCm 后端；requirements.txt 依赖会安装到 ComfyUI 的 Python 环境。",
    kind: "plugin",
    installable: true,
    repository: "https://github.com/iGavroche/rocm-ninodes",
    branch: "main",
    target: "rocm-ninodes",
    marker: "__init__.py",
    backends: ["rocm"],
    platforms: ["win32", "linux"],
    requirements: true,
  },
  {
    id: "xdit-comfyui",
    label: "xDiT for ComfyUI 多卡加速",
    description: "xDiT 的 ComfyUI 节点与工作流，面向多 GPU 并行推理。",
    note: "仅支持 Linux 上的 NVIDIA CUDA 或 AMD ROCm 后端；提供独立的 xDiT 节点与工作流，多 GPU 推理需自行配置；requirements.txt 可能从 git URL 安装 xfuser，pip 失败会直接显示。",
    kind: "plugin",
    installable: true,
    repository: "https://github.com/xdit-project/xdit-comfyui",
    branch: "main",
    target: "xdit-comfyui",
    marker: "__init__.py",
    backends: ["cuda", "rocm"],
    platforms: ["linux"],
    requirements: true,
  },
  {
    id: "migraphx",
    label: "MIGraphX 图优化加速",
    description: "AMD ROCm 平台的 MIGraphX 图优化加速节点。",
    note: "仅支持 Linux 上的 AMD ROCm 后端；需要系统预先安装 MIGraphX 库（上游 README 使用 sudo apt install migraphx）；安装后启动 ComfyUI 会为 ROCm 注入 /opt/rocm/lib 与 MIGRAPHX_MLIR_USE_SPECIFIC_OPS=attention。",
    kind: "plugin",
    installable: true,
    repository: "https://github.com/pnikolic-amd/ComfyUI_MIGraphX",
    branch: "main",
    target: "ComfyUI_MIGraphX",
    marker: "__init__.py",
    backends: ["rocm"],
    platforms: ["linux"],
    requirements: true,
    prerequisite: {
      id: "migraphx",
      label: "系统 MIGraphX 库",
      manual: "请手动安装系统 MIGraphX 库，例如在 Ubuntu 终端执行：sudo apt install migraphx（iGPU Draw 不会执行 sudo 或 apt）。",
    },
  },
  {
    id: "vision-plaid",
    label: "VisionPlaid（云端 FunArt）",
    description: "阿里云函数计算 FunArt 的托管加速引擎。",
    note: "仅作为云端托管引擎提供，没有公开的本地 ComfyUI 插件，无法在当前机器安装。",
    kind: "cloud",
    installable: false,
    backends: [],
    platforms: ["win32", "linux", "darwin"],
    reason: "VisionPlaid 是阿里云函数计算 FunArt 托管引擎，仅云端可用，没有公开的本地 ComfyUI 插件",
  },
  {
    id: "sage-attention",
    label: "SageAttention（ComfyUI CK）",
    description: "通过 ComfyUI 内置 comfy_kitchen 提供的 CK 注意力实现注意力加速。",
    note: "上游文档已改用 ComfyUI 内置 comfy_kitchen 与 --use-ck-attention，不再推荐独立 SageAttention wheel；请在「运行设置 → ComfyUI → 注意力实现」选择「ComfyUI CK（SageAttention）」。",
    kind: "attention",
    installable: false,
    backends: ["cuda", "rocm"],
    platforms: ["win32", "linux"],
  },
];

export function extensionById(id) {
  return EXTENSIONS.find((entry) => entry.id === id) ?? null;
}

// GitHub 源码归档地址：按分支从 codeload 下载 tar.gz，不使用 git clone。
export function codeloadArchiveUrl(entry) {
  const repository = new URL(entry.repository);
  const segments = repository.pathname.split("/").filter((segment) => segment !== "");
  if (segments.length < 2) {
    throw new Error(`无法解析扩展仓库地址：${entry.repository}`);
  }
  const [owner, name] = segments;
  return `https://codeload.github.com/${owner}/${name}/tar.gz/refs/heads/${entry.branch}`;
}
