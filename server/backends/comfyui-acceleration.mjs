// ComfyUI 工作流加速改写：纯函数，不读取文件系统或发起网络请求。
//
// 扩展只按开关改写已有内置工作流的模型加载、采样或 VAE 节点，保持工作流
// 其余节点与绑定不变，便于检查点、参考图与局部重绘工作流共同使用。

function replaceSource(workflow, source, target, skipId = null) {
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (nodeId === skipId) {
      continue;
    }
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (Array.isArray(value) && value.length === 2 && value[0] === source[0] && value[1] === source[1]) {
        node.inputs[input] = target;
      }
    }
  }
}

function uniqueNodeId(workflow, base) {
  let id = base;
  let index = 2;
  while (workflow[id] !== undefined) {
    id = `${base}-${index}`;
    index += 1;
  }
  return id;
}

function requireModelSource(modelSource) {
  if (!Array.isArray(modelSource) || modelSource.length !== 2 || typeof modelSource[0] !== "string") {
    throw new Error("当前 ComfyUI 工作流没有模型加载节点，无法启用该加速扩展");
  }
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.round(number) : fallback;
}

// ROCm Ninodes：替换标准 VAEDecode，并在不需要逐帧预览时替换采样节点。
// ROCm KSampler 会节流进度与预览，开启实时预览时保留标准 KSampler 以逐帧输出。
export function applyRocmNinodes(workflow, { sampler = true } = {}) {
  let changed = false;
  for (const node of Object.values(workflow)) {
    if (node.class_type !== "VAEDecode") {
      continue;
    }
    node.class_type = "ROCmVAEDecode";
    node.inputs ??= {};
    if (!Object.hasOwn(node.inputs, "tile_size")) {
      node.inputs.tile_size = 768;
    }
    if (!Object.hasOwn(node.inputs, "overlap")) {
      node.inputs.overlap = 96;
    }
    if (!Object.hasOwn(node.inputs, "use_rocm_optimizations")) {
      node.inputs.use_rocm_optimizations = true;
    }
    changed = true;
  }
  if (sampler || !changed) {
    for (const node of Object.values(workflow)) {
      if (node.class_type === "KSampler") {
        node.class_type = "ROCmKSampler";
        changed = true;
      } else if (node.class_type === "KSamplerAdvanced") {
        node.class_type = "ROCmKSamplerAdvanced";
        changed = true;
      }
    }
  }
  if (!changed) {
    throw new Error("当前 ComfyUI 工作流没有可替换的 KSampler 或 VAEDecode 节点");
  }
  return workflow;
}

// TensorRT：新增 TensorRTLoader，替换所有引用原模型输出的输入，保留原检查点的 CLIP/VAE。
export function applyTensorRTLoader(workflow, modelSource, engine) {
  requireModelSource(modelSource);
  const id = uniqueNodeId(workflow, "tensorrt-loader-1");
  workflow[id] = {
    class_type: "TensorRTLoader",
    inputs: {
      unet_name: engine.engine,
      model_type: engine.modelType,
    },
  };
  const source = [id, 0];
  replaceSource(workflow, modelSource, source, id);
  return source;
}

// MIGraphX：插入编译节点并替换模型输出引用。
export function applyMIGraphX(workflow, modelSource, options) {
  requireModelSource(modelSource);
  const id = uniqueNodeId(workflow, "migraphx-1");
  const modelType = typeof options.modelType === "string" && options.modelType !== ""
    ? options.modelType
    : "sdxl_base";
  workflow[id] = {
    class_type: "CompileDiffusersMIGraphX",
    inputs: {
      model: modelSource,
      force_compile: false,
      model_type: modelType,
      batch_size: positiveInteger(options.batchSize, 1),
      width: positiveInteger(options.width, 1024),
      height: positiveInteger(options.height, 1024),
      data_type: "fp16",
      context: options.context === true,
    },
  };
  const source = [id, 0];
  replaceSource(workflow, modelSource, source, id);
  return source;
}
