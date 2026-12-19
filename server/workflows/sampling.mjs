// 工作流采样目标识别：找到可写入采样器与调度器的节点输入。
//
// KSampler / KSamplerAdvanced 直接使用自身输入；SamplerCustomAdvanced 的
// 采样器与调度器位于各自链接节点上，其中部分调度器节点（如 Flux2Scheduler）
// 没有可选调度器输入，只返回采样器目标。

function linkedNode(workflow, value) {
  if (!Array.isArray(value) || typeof value[0] !== "string") {
    return null;
  }
  const node = workflow[value[0]];
  return node !== null && typeof node === "object" ? [value[0], node] : null;
}

function stringInput(node, key) {
  if (node === null || typeof node !== "object" || node.inputs === null || typeof node.inputs !== "object") {
    return null;
  }
  const value = node.inputs[key];
  return typeof value === "string" ? value : null;
}

function target(nodeId, node, key) {
  const value = stringInput(node, key);
  if (value === null) {
    return null;
  }
  return { nodeId, key, value };
}

export function findSamplingTargets(workflow) {
  if (workflow === null || typeof workflow !== "object" || Array.isArray(workflow)) {
    return { sampler: null, scheduler: null };
  }
  for (const [nodeId, node] of Object.entries(workflow)) {
    if (node === null || typeof node !== "object" || typeof node.class_type !== "string") {
      continue;
    }
    if (node.class_type === "KSampler" || node.class_type === "KSamplerAdvanced") {
      return {
        sampler: target(nodeId, node, "sampler_name"),
        scheduler: target(nodeId, node, "scheduler"),
      };
    }
    if (node.class_type === "SamplerCustomAdvanced") {
      const samplerNode = linkedNode(workflow, node.inputs?.sampler);
      const schedulerNode = linkedNode(workflow, node.inputs?.sigmas);
      return {
        sampler: samplerNode === null ? null : target(samplerNode[0], samplerNode[1], "sampler_name"),
        scheduler: schedulerNode === null ? null : target(schedulerNode[0], schedulerNode[1], "scheduler"),
      };
    }
  }
  return { sampler: null, scheduler: null };
}
