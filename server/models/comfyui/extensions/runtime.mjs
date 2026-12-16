// ComfyUI 加速扩展运行时：纯逻辑判断与启动环境变量转换。
//
// 本模块不读取文件系统、不启动进程，也不引用后端运行模块，供状态检查、
// 安装流程与 ComfyUI 启动环境共同复用。

const BACKEND_LABELS = {
  cuda: "NVIDIA CUDA",
  rocm: "AMD ROCm",
  unknown: "未检测到 CUDA 或 ROCm 后端",
};

const PLATFORM_LABELS = {
  win32: "Windows",
  linux: "Linux",
  darwin: "macOS",
};

const MIGRAPHX_ROCM_LIB = "/opt/rocm/lib";

export function backendFromTorch(info) {
  const hip = info?.hip;
  if (typeof hip === "string" && hip.trim() !== "") {
    return "rocm";
  }
  const cuda = info?.cuda;
  if (cuda !== null && cuda !== undefined && String(cuda).trim() !== "") {
    return "cuda";
  }
  return "unknown";
}

export function backendLabel(backend) {
  return BACKEND_LABELS[backend] ?? "未检测到 CUDA 或 ROCm 后端";
}

export function platformLabel(platform) {
  return PLATFORM_LABELS[platform] ?? String(platform ?? "未知平台");
}

function backendList(backends) {
  return backends.map((backend) => backendLabel(backend)).join(" 或 ");
}

function platformList(platforms) {
  return platforms.map((platform) => platformLabel(platform)).join(" 或 ");
}

// 根据目录声明与当前环境判断扩展是否可用、被前提依赖阻止或不受支持。
export function extensionAvailability(entry, context) {
  const platform = context.platform;
  const backend = context.backend ?? "unknown";

  if (entry.kind === "cloud" || entry.reason) {
    return {
      supported: false,
      blocked: false,
      reason: entry.reason ?? "该扩展仅云端提供，不支持本地安装",
      manualInstruction: "",
    };
  }
  if (context.homeAvailable !== true) {
    return {
      supported: false,
      blocked: false,
      reason: "未找到 ComfyUI 安装目录，无法管理该扩展",
      manualInstruction: "",
    };
  }
  if (Array.isArray(entry.platforms) && !entry.platforms.includes(platform)) {
    return {
      supported: false,
      blocked: false,
      reason: `${entry.label} 仅支持 ${platformList(entry.platforms)}，当前平台为 ${platformLabel(platform)}`,
      manualInstruction: "",
    };
  }
  if (entry.kind === "attention") {
    if (!Array.isArray(entry.backends) || !entry.backends.includes(backend)) {
      return {
        supported: false,
        blocked: false,
        reason: backend === "unknown"
          ? "当前 ComfyUI 未检测到 CUDA 或 ROCm PyTorch 后端，无法确认 SageAttention 的 ComfyUI CK 支持"
          : `SageAttention 的 ComfyUI CK 仅适用于 ${backendList(entry.backends)} 后端，当前为 ${backendLabel(backend)}`,
        manualInstruction: "",
      };
    }
    if (context.comfyKitchen === true) {
      return { supported: true, blocked: false, reason: "", manualInstruction: "" };
    }
    if (context.sageAttention === true) {
      return {
        supported: false,
        blocked: false,
        reason: "已检测到独立 sageattention 包，但上游文档建议改用 ComfyUI 内置 comfy_kitchen 与 --use-ck-attention；请升级 ComfyUI，不要单独安装 wheel",
        manualInstruction: "",
      };
    }
    return {
      supported: false,
      blocked: false,
      reason: "当前 ComfyUI Python 未检测到 comfy_kitchen，无法使用 CK 注意力；请升级 ComfyUI，不要安装独立 SageAttention wheel",
      manualInstruction: "",
    };
  }
  if (!Array.isArray(entry.backends) || !entry.backends.includes(backend)) {
    return {
      supported: false,
      blocked: false,
      reason: backend === "unknown"
        ? "当前 ComfyUI 未检测到 CUDA 或 ROCm PyTorch 后端，无法安装该扩展"
        : `${entry.label} 仅支持 ${backendList(entry.backends)} 后端，当前为 ${backendLabel(backend)}`,
      manualInstruction: "",
    };
  }
  if (entry.prerequisite && context.prerequisiteAvailable !== true) {
    return {
      supported: true,
      blocked: true,
      reason: `${entry.label} 缺少系统依赖：${entry.prerequisite.label}（未在 /opt/rocm/lib 等目录找到 libmigraphx）`,
      manualInstruction: entry.prerequisite.manual,
    };
  }
  return { supported: true, blocked: false, reason: "", manualInstruction: "" };
}

// 已安装 MIGraphX 的 ROCm Linux 环境启动 ComfyUI 时注入库路径与注意力算子开关。
export function extensionLaunchEnv(env, options) {
  if (options.platform !== "linux" || options.backend !== "rocm" || options.migraphxInstalled !== true) {
    return env;
  }
  const current = typeof env.PYTHONPATH === "string" ? env.PYTHONPATH : "";
  const entries = current.split(":").filter((item) => item !== "" && item !== MIGRAPHX_ROCM_LIB);
  const pythonPath = [MIGRAPHX_ROCM_LIB, ...entries].join(":");
  return {
    ...env,
    PYTHONPATH: pythonPath,
    MIGRAPHX_MLIR_USE_SPECIFIC_OPS: "attention",
  };
}

export function idleInstallState() {
  return {
    running: false,
    phase: "idle",
    detail: "",
    error: null,
    startedAt: 0,
    finishedAt: 0,
  };
}

export function installStateFor(state, id) {
  if (state.id !== id) {
    return idleInstallState();
  }
  return {
    running: state.running,
    phase: state.phase,
    detail: state.detail,
    error: state.error,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
  };
}
