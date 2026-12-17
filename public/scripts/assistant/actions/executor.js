// 助手客户端动作执行器：按顺序校验实时状态并执行，记录每步中文反馈并持久化。
//
// 生成类动作会等待提交成功后才关闭助手，随后在后台跟踪完成/失败并更新动作卡片；
// 删除动作必须先进入等待确认状态，只有用户点击确认按钮才会真正删除。

import { el, setStatus } from "../../core/dom.js";
import { revealTab, syncMobileDock } from "../../core/layout.js";
import { writeSettings } from "../../core/settings.js";
import { MODES, availablePresets, currentPreset, state } from "../../core/store.js";
import { selectModelPreset } from "../../generation/catalog/model-select.js";
import { refreshLoras, syncChannel, syncUi } from "../../generation/catalog/sync.js";
import { generate } from "../../generation/generator/run.js";
import { MAX_SEED, randomSeedValue } from "../../generation/params.js";
import { renderContext } from "../draw-attachments.js";
import { persistChat } from "../draw-state.js";
import { assistantImagePresets, updateAssistantImageModel } from "../settings-store.js";
import { applyLoraAction } from "./loras.js";
import {
  applyUpdateResults,
  applyUseResult,
  executeDeleteResults,
  prepareDeleteResults,
  prepareUseResult,
  purposeLabel,
} from "./library.js";
import { applyNavigate } from "./navigation.js";
import { addCandidateReferences, applyReferenceAction } from "./references.js";

function fail(message) {
  throw new Error(message);
}

function currentSize() {
  return {
    width: Number(el.width.value),
    height: Number(el.height.value),
  };
}

function validateSize(preset, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    fail("宽度与高度需要是整数");
  }
  const minimum = preset.minSize ?? 64;
  if (width < minimum || height < minimum) {
    fail(`当前模型最小尺寸为 ${minimum} × ${minimum}`);
  }
  const multiple = Math.max(1, Number(preset.sizeMultiple) || 1);
  if (width % multiple !== 0 || height % multiple !== 0) {
    fail(`当前模型要求宽高为 ${multiple} 的倍数`);
  }
  if (preset.fixedSize === true && (width !== preset.width || height !== preset.height)) {
    fail(`${preset.label} 固定使用 ${preset.width} × ${preset.height}`);
  }
  if (preset.upscale === true && width !== height) {
    fail("放大模型输出需要是正方形尺寸");
  }
  if (Array.isArray(preset.sizes) && preset.sizes.length > 0 && !preset.sizes.includes(`${width}x${height}`)) {
    const options = preset.sizes.slice(0, 8).join("、");
    fail(`${preset.label} 不接受 ${width} × ${height}，可选尺寸：${options}${preset.sizes.length > 8 ? "…" : ""}`);
  }
}

function optionValues(select, fallback) {
  const values = Array.isArray(fallback) && fallback.length > 0
    ? fallback
    : Array.from(select?.options ?? []).map((option) => option.value).filter((value) => value !== "");
  return values;
}

function validateSteps(preset, steps) {
  if (!Number.isInteger(steps) || steps < 1 || steps > 100) {
    fail("步数需要是 1 到 100 的整数");
  }
  if (Array.isArray(preset.stepsOptions) && preset.stepsOptions.length > 0 && !preset.stepsOptions.includes(steps)) {
    fail(`${preset.label} 只接受 ${preset.stepsOptions.join(" 或 ")} 步`);
  }
}

function validateCfg(cfg) {
  if (typeof cfg !== "number" || !Number.isFinite(cfg) || cfg < 0 || cfg > 20) {
    fail("CFG 需要是 0 到 20 之间的数字");
  }
}

function validateCount(preset, count) {
  if (!Number.isInteger(count) || count < 1 || count > 8) {
    fail("图片数量需要是 1 到 8 的整数");
  }
  if (preset.fixedBatch === true && count !== 1) {
    fail(`${preset.label} 每次只生成一张图片`);
  }
}

function onlineRestriction(preset, field) {
  if (preset.channel === "online") {
    fail(`在线模型的${field}由供应商接口控制，不能在工作台调整`);
  }
}

// 只校验并生成变更计划，不改动界面；任何错误都发生在写入之前。
function planParameterChanges(args, preset) {
  const plan = {};
  const labels = [];
  if (args.prompt !== undefined) {
    if (typeof args.prompt !== "string") {
      fail("提示词需要是字符串");
    }
    plan.prompt = args.prompt.trim();
    labels.push("提示词");
  }
  if (args.negative_prompt !== undefined) {
    if (typeof args.negative_prompt !== "string") {
      fail("负向提示词需要是字符串");
    }
    plan.negativePrompt = args.negative_prompt.trim();
    labels.push("负向词");
  }
  if (args.width !== undefined || args.height !== undefined) {
    const current = currentSize();
    const width = args.width ?? current.width;
    const height = args.height ?? current.height;
    validateSize(preset, width, height);
    plan.width = width;
    plan.height = height;
    labels.push(`尺寸 ${width}×${height}`);
  }
  if (args.steps !== undefined) {
    onlineRestriction(preset, "步数");
    validateSteps(preset, args.steps);
    plan.steps = args.steps;
    labels.push(`${args.steps} 步`);
  }
  if (args.cfg !== undefined) {
    onlineRestriction(preset, "CFG");
    validateCfg(args.cfg);
    plan.cfg = args.cfg;
    labels.push(`CFG ${args.cfg}`);
  }
  if (args.seed !== undefined || args.seed_mode !== undefined) {
    onlineRestriction(preset, "种子");
    if (args.seed !== undefined && args.seed_mode === "random") {
      fail("固定种子与随机种子模式不能同时设置");
    }
    if (args.seed !== undefined) {
      if (!Number.isInteger(args.seed) || args.seed < 0 || args.seed > MAX_SEED) {
        fail(`固定种子需要是 0 到 ${MAX_SEED} 的整数`);
      }
      plan.seed = args.seed;
      plan.seedMode = "fixed";
      labels.push(`固定种子 ${args.seed}`);
    } else if (args.seed_mode === "random") {
      plan.seedMode = "random";
      labels.push("随机种子");
    } else if (args.seed_mode === "fixed") {
      const existing = Number(el.seed.value);
      plan.seedMode = "fixed";
      if (el.seed.value.trim() === "" || !Number.isInteger(existing) || existing < 0 || existing > MAX_SEED) {
        plan.seed = randomSeedValue();
      }
      labels.push("固定种子");
    }
  }
  if (args.count !== undefined) {
    onlineRestriction(preset, "生成张数");
    validateCount(preset, args.count);
    plan.count = args.count;
    labels.push(`${args.count} 张`);
  }
  if (args.mode !== undefined) {
    if (!["generations", "edits", "inpaint"].includes(args.mode)) {
      fail(`不支持的模式：${args.mode}`);
    }
    if (args.mode === "edits" && (preset.referenceLimit ?? 0) <= 0) {
      fail(`${preset.label} 不支持参考图，不能进入图生图模式`);
    }
    if (args.mode === "inpaint" && (preset.mask !== true || (preset.referenceLimit ?? 0) <= 0)) {
      fail(`${preset.label} 不支持局部重绘`);
    }
    if (args.mode === "generations" && preset.requiresReference === true) {
      fail(`${preset.label} 需要参考图，请使用图生图模式并添加参考图`);
    }
    plan.mode = args.mode;
    labels.push(MODES[args.mode].label);
  }
  if (args.sampler !== undefined) {
    if (preset.channel === "online") {
      onlineRestriction(preset, "采样器");
    }
    const ready = preset.channel === "sd-cpp" || preset.channel === "thenoise";
    if (!ready) {
      fail(`当前通道 ${preset.channelLabel} 不支持调整采样器`);
    }
    if (typeof args.sampler !== "string" || args.sampler.trim() === "") {
      fail("采样器名称不能为空");
    }
    const sampler = args.sampler.trim();
    const available = optionValues(el.samplerSelect, state.samplers);
    if (available.length === 0) {
      fail("当前没有可用的采样器列表");
    }
    if (!available.includes(sampler)) {
      fail(`不支持的采样器：${sampler}。可选：${available.slice(0, 10).join("、")}`);
    }
    plan.sampler = sampler;
    labels.push(`采样器 ${sampler}`);
  }
  if (args.scheduler !== undefined) {
    if (preset.channel === "online") {
      onlineRestriction(preset, "调度器");
    }
    if (preset.channel !== "sd-cpp") {
      fail(`当前通道 ${preset.channelLabel} 不支持调整调度器`);
    }
    if (typeof args.scheduler !== "string" || args.scheduler.trim() === "") {
      fail("调度器名称不能为空");
    }
    const scheduler = args.scheduler.trim();
    const available = optionValues(el.schedulerSelect, state.schedulers);
    if (available.length === 0) {
      fail("当前没有可用的调度器列表");
    }
    if (!available.includes(scheduler)) {
      fail(`不支持的调度器：${scheduler}。可选：${available.slice(0, 10).join("、")}`);
    }
    plan.scheduler = scheduler;
    labels.push(`调度器 ${scheduler}`);
  }
  if (args.strength !== undefined) {
    onlineRestriction(preset, "重绘强度");
    if (typeof args.strength !== "number" || !Number.isFinite(args.strength) || args.strength < 0.05 || args.strength > 1) {
      fail("重绘强度需要在 0.05 到 1 之间");
    }
    plan.strength = args.strength;
    labels.push(`重绘强度 ${args.strength}`);
  }
  return { plan, labels };
}

function parseSeedMode(args) {
  if (args.seed_mode !== undefined && !["fixed", "random"].includes(args.seed_mode)) {
    fail("seed_mode 只能是 fixed 或 random");
  }
}

async function waitForLoraCheck(timeoutMs = 12000) {
  if (!state.loraChecking) {
    return;
  }
  await new Promise((resolve) => {
    let timer = null;
    const finish = () => {
      if (state.loraChecking) {
        return;
      }
      cleanup();
      resolve();
    };
    const expire = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      document.removeEventListener("loras-settled", finish);
      clearTimeout(timer);
    };
    document.addEventListener("loras-settled", finish);
    timer = setTimeout(expire, timeoutMs);
  });
}

async function applyPlan(plan) {
  if (plan.prompt !== undefined) {
    el.prompt.value = plan.prompt;
  }
  if (plan.negativePrompt !== undefined) {
    el.negativePrompt.value = plan.negativePrompt;
  }
  if (plan.width !== undefined) {
    el.width.value = String(plan.width);
    el.height.value = String(plan.height);
  }
  if (plan.steps !== undefined) {
    el.steps.value = String(plan.steps);
  }
  if (plan.cfg !== undefined) {
    el.cfg.value = String(plan.cfg);
  }
  if (plan.seed !== undefined) {
    el.seed.value = String(plan.seed);
  }
  if (plan.seedMode === "random") {
    el.randomSeedMode.checked = true;
  } else if (plan.seedMode === "fixed" || plan.seed !== undefined) {
    el.randomSeedMode.checked = false;
  }
  if (plan.count !== undefined) {
    el.count.value = String(plan.count);
  }
  if (plan.sampler !== undefined) {
    el.samplerSelect.value = plan.sampler;
  }
  if (plan.scheduler !== undefined) {
    el.schedulerSelect.value = plan.scheduler;
  }
  if (plan.strength !== undefined) {
    el.denoisingStrength.value = String(plan.strength);
  }
  let modeChanged = false;
  if (plan.mode !== undefined && state.mode !== plan.mode) {
    state.mode = plan.mode;
    modeChanged = true;
  }
  if (modeChanged) {
    await syncChannel();
    await waitForLoraCheck();
  }
  syncUi();
  syncMobileDock();
  writeSettings();
}

function planDrawArgs(result, args, preset, { write }) {
  const changes = {};
  for (const key of ["prompt", "negative_prompt", "width", "height", "count"]) {
    if (args[key] !== undefined) {
      changes[key] = args[key];
    }
  }
  if (write) {
    if (typeof args.prompt !== "string" || args.prompt.trim() === "") {
      fail("提示词不能为空");
    }
  } else if (args.prompt !== undefined && (typeof args.prompt !== "string" || args.prompt.trim() === "")) {
    fail("提示词不能为空");
  }
  const { plan, labels } = planParameterChanges(changes, preset);

  const candidateImages = Array.isArray(result.candidateImages) ? result.candidateImages : [];
  const refIndices = [];
  if (args.reference_indices !== undefined) {
    if (!Array.isArray(args.reference_indices)) {
      fail("reference_indices 需要是数组");
    }
    const seen = new Set();
    for (const index of args.reference_indices) {
      if (!Number.isInteger(index) || index < 0 || index >= candidateImages.length) {
        fail(`本轮候选图片序号 ${index} 不存在（本轮共 ${candidateImages.length} 张图片）`);
      }
      if (seen.has(index)) {
        continue;
      }
      seen.add(index);
      refIndices.push(index);
    }
  }
  if (refIndices.length > 0) {
    const limit = preset.referenceLimit ?? 0;
    if (limit <= 0) {
      fail(`当前模型 ${preset.label} 不支持参考图`);
    }
    if (state.references.length + refIndices.length > limit) {
      fail(`当前模型最多接收 ${limit} 张参考图，画布已有 ${state.references.length} 张，最多还能添加 ${limit - state.references.length} 张`);
    }
  }
  const finalPrompt = plan.prompt !== undefined ? plan.prompt : el.prompt.value.trim();
  if (preset.promptRequired !== false && finalPrompt === "" && (write || args.prompt !== undefined)) {
    fail("提示词不能为空");
  }
  const totalRefs = state.references.length + refIndices.length;
  let predictedMode = plan.mode ?? state.mode;
  if (refIndices.length > 0 && (predictedMode === "generations" || (predictedMode === "inpaint" && preset.mask !== true))) {
    predictedMode = "edits";
  }
  if (predictedMode !== "generations" && (preset.referenceLimit ?? 0) <= 0) {
    fail(`当前模型 ${preset.label} 不支持参考图`);
  }
  if (predictedMode !== "generations" && totalRefs > (preset.referenceLimit ?? 0)) {
    fail(`当前模型最多接收 ${preset.referenceLimit} 张参考图`);
  }
  return { plan, labels, refIndices, predictedMode, finalPrompt, totalRefs };
}

function validateGeneratePreparation(preset, prepared) {
  if (state.busy) {
    fail("当前有作业正在运行，请等待结束或停止后再生成");
  }
  if (state.loraChecking) {
    fail("正在确认当前模型支持的 LoRA，请稍后再生成");
  }
  if (preset.promptRequired !== false && prepared.finalPrompt === "") {
    fail("请填写提示词");
  }
  if (prepared.predictedMode === "edits") {
    if ((preset.referenceLimit ?? 0) <= 0) {
      fail(`${preset.label} 不支持参考图，不能进行图生图`);
    }
    if (prepared.totalRefs === 0) {
      fail("图生图需要先添加一张参考图");
    }
  }
  if (prepared.predictedMode === "inpaint") {
    if (preset.mask !== true) {
      fail(`${preset.label} 不支持局部重绘`);
    }
    if (prepared.totalRefs === 0) {
      fail("局部重绘需要先添加一张参考图");
    }
    if (state.maskPainted !== true) {
      fail("局部重绘需要先在画布上涂抹需要重绘的区域");
    }
  }
  if (prepared.predictedMode === "generations" && preset.requiresReference === true) {
    fail(`${preset.label} 需要参考图，请先添加参考图`);
  }
  if (prepared.predictedMode !== "generations" && prepared.totalRefs > (preset.referenceLimit ?? 0)) {
    fail(`当前模型最多接收 ${preset.referenceLimit} 张参考图，当前已有 ${prepared.totalRefs} 张`);
  }
}

function validateGenerateState(preset) {
  if (state.busy) {
    fail("当前有作业正在运行，请等待结束或停止后再生成");
  }
  if (state.loraChecking) {
    fail("正在确认当前模型支持的 LoRA，请稍后再生成");
  }
  if (preset.promptRequired !== false && el.prompt.value.trim() === "") {
    fail("请填写提示词");
  }
  if (state.mode === "edits" && state.references.length === 0) {
    fail("图生图需要先添加一张参考图");
  }
  if (state.mode === "edits" && (preset.referenceLimit ?? 0) <= 0) {
    fail(`${preset.label} 不支持参考图，不能进行图生图`);
  }
  if (state.mode === "inpaint") {
    if (preset.mask !== true) {
      fail(`${preset.label} 不支持局部重绘`);
    }
    if (state.references.length === 0) {
      fail("局部重绘需要先添加一张参考图");
    }
    if (state.maskPainted !== true) {
      fail("局部重绘需要先在画布上涂抹需要重绘的区域");
    }
  }
  if (state.mode === "generations" && preset.requiresReference === true) {
    fail(`${preset.label} 需要参考图，请先添加参考图`);
  }
  if (state.mode !== "generations" && state.references.length > (preset.referenceLimit ?? 0)) {
    fail(`当前模型最多接收 ${preset.referenceLimit} 张参考图，当前已有 ${state.references.length} 张`);
  }
}

function drawSummary(preset, prepared) {
  const width = prepared.plan.width ?? Number(el.width.value);
  const height = prepared.plan.height ?? Number(el.height.value);
  const count = prepared.plan.count ?? Number(el.count.value);
  const mode = MODES[prepared.predictedMode]?.label ?? prepared.predictedMode;
  const refs = prepared.totalRefs > 0 && prepared.predictedMode !== "generations" ? ` · 参考图 ${prepared.totalRefs} 张` : "";
  return `${preset.label} · ${width}×${height} · ${count} 张 · ${mode}${refs}`;
}

function persistAndRender(hooks) {
  persistChat();
  hooks.rerender?.();
}

async function startGenerationAction(result, call, hooks, label = "生成") {
  const preset = currentPreset();
  if (preset === null) {
    fail("请先选择图像模型");
  }
  validateGenerateState(preset);
  if (result.generationStarted === true) {
    fail("本轮已经有一个生成作业，请等待完成后再试");
  }
  result.generationStarted = true;
  call.execution = { status: "running", message: `正在提交${label}…` };
  persistAndRender(hooks);
  const promise = generate({
    onSubmitted: () => {
      call.execution = { status: "running", message: `正在${label}中…` };
      setStatus("AI 已调用绘图工具", "正在开始生成");
      revealTab("compose");
      hooks.closeAssistant?.();
      persistAndRender(hooks);
    },
  }).then((outcome) => {
    result.generationStarted = false;
    if (outcome?.ok === true) {
      const count = Number(outcome.result?.imageCount ?? outcome.result?.images?.length ?? 0);
      call.execution = {
        status: "ok",
        message: count > 0 ? `${label}完成：${count} 个结果` : `${label}完成`,
      };
    } else if (outcome?.cancelled === true) {
      call.execution = { status: "cancelled", message: "已停止生成" };
    } else {
      call.execution = { status: "error", message: String(outcome?.error ?? `${label}失败`) };
    }
    persistAndRender(hooks);
  }).catch((error) => {
    result.generationStarted = false;
    call.execution = { status: "error", message: String(error.message ?? error) };
    persistAndRender(hooks);
  });
  void promise;
  return { async: true };
}

async function executeDrawAction(result, call, hooks, args, options = {}) {
  const preset = currentPreset();
  if (preset === null) {
    fail("请先选择图像模型");
  }
  const write = options.write === true;
  const prepared = planDrawArgs(result, args, preset, { write });
  if (!write) {
    validateGeneratePreparation(preset, prepared);
  }
  await applyPlan(prepared.plan);
  let referenceMessage = "";
  if (prepared.refIndices.length > 0) {
    const outcome = await addCandidateReferences(prepared.refIndices, result.candidateImages);
    referenceMessage = outcome.message;
  }
  if (write) {
    setStatus("AI 提示词已自动填入", "可以继续修改或直接生成");
    const parts = [];
    if (prepared.labels.length > 0) {
      parts.push(`已填入画布：${prepared.labels.join("、")}`);
    } else {
      parts.push("已把提示词填入画布");
    }
    if (referenceMessage !== "") {
      parts.push(referenceMessage);
    }
    return { message: parts.join("；") };
  }
  const label = currentPreset()?.upscale === true ? "放大" : "生成";
  return startGenerationAction(result, call, hooks, label);
}

async function executeSetModel(args, hooks) {
  const id = typeof args.preset_id === "string" ? args.preset_id.trim() : "";
  if (id === "") {
    fail("缺少模型 id");
  }
  const preset = availablePresets().find((item) => item.id === id);
  if (preset === undefined) {
    const exists = state.catalog.presets.find((item) => item.id === id);
    if (exists !== undefined && exists.usable === false) {
      fail(`模型 ${exists.label} 当前不可用`);
    }
    fail(`未找到可用模型“${id}”，请使用上下文 presets 中的准确 id`);
  }
  const current = currentPreset();
  if (current !== null && current.id === preset.id) {
    if (assistantImagePresets().some((item) => item.id === preset.id)) {
      updateAssistantImageModel(preset.id);
    }
    return { message: `当前已经是 ${preset.label}` };
  }
  if (!selectModelPreset(preset.id)) {
    fail(`无法切换到模型 ${preset.label}`);
  }
  if (assistantImagePresets().some((item) => item.id === preset.id)) {
    updateAssistantImageModel(preset.id);
  }
  await refreshLoras();
  await waitForLoraCheck();
  setStatus("AI 已切换模型", preset.label);
  return { message: `已切换模型：${preset.label}（${preset.channelLabel}）` };
}

async function executeSetParameters(args) {
  const preset = currentPreset();
  if (preset === null) {
    fail("请先选择图像模型");
  }
  parseSeedMode(args);
  const { plan, labels } = planParameterChanges(args, preset);
  if (labels.length === 0) {
    fail("没有需要修改的参数");
  }
  await applyPlan(plan);
  setStatus("AI 已更新生成参数", labels.join(" · "));
  return { message: `已设置：${labels.join("、")}` };
}

async function executeUseResultAction(result, call, hooks) {
  const args = call.arguments ?? {};
  const prepared = await prepareUseResult(args);
  const outcome = await applyUseResult(args, prepared);
  if (!outcome.needsGeneration) {
    return { message: outcome.message };
  }
  await waitForLoraCheck();
  const label = args.purpose === "upscale" ? "放大" : "重新生成";
  return startGenerationAction(result, call, hooks, label);
}

async function dispatchAction(result, call, hooks, options) {
  const args = call.arguments ?? {};
  switch (call.name) {
    case "write_prompt":
      return executeDrawAction(result, call, hooks, args, { write: true });
    case "generate_image":
      return executeDrawAction(result, call, hooks, args, { write: false });
    case "set_model":
      return executeSetModel(args, hooks);
    case "set_parameters":
      return executeSetParameters(args);
    case "manage_loras": {
      const outcome = await applyLoraAction(args);
      return { message: outcome.message };
    }
    case "manage_references":
      return applyReferenceAction(args, { candidateImages: result.candidateImages });
    case "update_results":
      return applyUpdateResults(args);
    case "use_result":
      return executeUseResultAction(result, call, hooks);
    case "navigate":
      return applyNavigate(args, hooks);
    default:
      fail(`不支持的操作：${call.name}`);
  }
}

function isGenerationAction(call) {
  if (call.name === "generate_image") {
    return true;
  }
  if (call.name === "use_result") {
    const purpose = call.arguments?.purpose;
    return purpose === "regenerate" || purpose === "upscale";
  }
  return false;
}

async function runAction(result, call, hooks, options) {
  call.execution = { status: "running", message: "正在执行…" };
  hooks.rerender?.();
  try {
    const outcome = await dispatchAction(result, call, hooks, options);
    if (outcome?.async === true) {
      return;
    }
    call.execution = { status: "ok", message: outcome?.message ?? "已完成" };
  } catch (error) {
    const message = String(error?.message ?? error ?? "操作失败");
    call.execution = { status: "error", message };
    setStatus("助手操作失败", message);
  }
  if (call.name !== "navigate") {
    renderContext();
  }
  persistAndRender(hooks);
}

async function preparePendingDelete(call) {
  try {
    const prepared = await prepareDeleteResults(call.arguments ?? {});
    call.execution = {
      status: "awaiting",
      message: prepared.message,
      confirmLabel: "确认删除",
      cancelLabel: "取消",
      danger: true,
      details: prepared.details,
    };
  } catch (error) {
    call.execution = { status: "error", message: String(error?.message ?? error) };
  }
}

async function preparePendingGeneration(result, call) {
  const args = call.arguments ?? {};
  try {
    if (call.name === "generate_image") {
      const preset = currentPreset();
      if (preset === null) {
        fail("请先选择图像模型");
      }
      const prepared = planDrawArgs(result, args, preset, { write: false });
      validateGeneratePreparation(preset, prepared);
      call.execution = {
        status: "awaiting",
        message: `等待确认后生成（${drawSummary(preset, prepared)}）`,
        confirmLabel: "确认生成",
        cancelLabel: "取消",
      };
    } else {
      const prepared = await prepareUseResult(args);
      const label = purposeLabel(args.purpose);
      call.execution = {
        status: "awaiting",
        message: `等待确认后${label}：${prepared.summary}`,
        confirmLabel: args.purpose === "upscale" ? "确认放大" : "确认重新生成",
        cancelLabel: "取消",
        details: prepared.preset === null ? [] : [`放大模型：${prepared.preset.label}`],
      };
    }
  } catch (error) {
    call.execution = { status: "error", message: String(error?.message ?? error) };
  }
}

export async function executeActions(result, hooks = {}, options = {}) {
  const actions = Array.isArray(result.actions) ? result.actions : [];
  if (actions.length === 0) {
    return;
  }
  const autoGenerate = options.autoGenerate !== false;
  result.generationStarted = false;
  hooks.rerender?.();
  for (const call of actions) {
    if (call === null || typeof call !== "object") {
      continue;
    }
    if (call.execution !== undefined) {
      continue;
    }
    if (typeof call.error === "string" && call.error !== "") {
      call.execution = { status: "error", message: call.error };
      persistAndRender(hooks);
      continue;
    }
    if (call.name === "delete_results") {
      call.execution = { status: "running", message: "正在准备删除确认…" };
      hooks.rerender?.();
      await preparePendingDelete(call);
      persistAndRender(hooks);
      continue;
    }
    if (!autoGenerate && isGenerationAction(call)) {
      call.execution = { status: "running", message: "正在检查生成条件…" };
      hooks.rerender?.();
      await preparePendingGeneration(result, call);
      persistAndRender(hooks);
      continue;
    }
    await runAction(result, call, hooks, { confirmed: true });
  }
}

export async function confirmAction(result, call, hooks = {}) {
  if (call === null || typeof call !== "object") {
    return;
  }
  if (call.execution?.status !== "awaiting") {
    return;
  }
  if (call.name === "delete_results") {
    call.execution = { status: "running", message: "正在删除结果…" };
    hooks.rerender?.();
    try {
      const outcome = await executeDeleteResults(call.arguments?.result_ids);
      call.execution = { status: "ok", message: outcome.message };
    } catch (error) {
      const message = String(error?.message ?? error ?? "删除失败");
      call.execution = { status: "error", message };
      setStatus("助手操作失败", message);
    }
    persistAndRender(hooks);
    return;
  }
  await runAction(result, call, hooks, { confirmed: true });
}

export function cancelAction(result, call, hooks = {}) {
  if (call === null || typeof call !== "object") {
    return;
  }
  if (call.execution?.status !== "awaiting") {
    return;
  }
  call.execution = { status: "cancelled", message: "已取消" };
  persistAndRender(hooks);
}
