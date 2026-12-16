// 生成结果详情：事实、提示词与 LoRA 的统一渲染。

import { channelLabel } from "../generation/catalog/channels.js";
import { create } from "../core/ui.js";

function fact(label, value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const row = create("div", "viewer-fact");
  row.append(create("dt", "", label), create("dd", "", String(value)));
  return row;
}

function seconds(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 50 ? `${(number / 1000).toFixed(1)} 秒` : "";
}

function timingFacts(result) {
  const timings = result.timings;
  if (timings === null || typeof timings !== "object") {
    return [];
  }
  return [
    fact("排队", seconds(timings.queued)),
    fact("下载", seconds(timings.downloading)),
    fact("模型加载", seconds(timings.loading)),
    fact("生成", seconds(timings.generating)),
    fact("保存", seconds(timings.saving)),
  ];
}

export function renderFacts(container, result) {
  const facts = [
    fact("模型", result.presetLabel),
    fact("通道", result.channelLabel || channelLabel(result.channel)),
    fact("模式", result.modeLabel),
    fact("尺寸", `${result.width} × ${result.height}`),
    fact("步数", result.steps),
    fact("引导强度", result.cfgScale),
    fact("种子", `${result.seed}${result.seedMode === "random" ? " · 随机" : " · 固定"}`),
    fact("采样器", result.sampler),
    fact("调度器", result.scheduler),
    fact("张数", result.batchSize),
    fact("重绘强度", result.mode === "edits" || result.mode === "inpaint" ? result.strength : ""),
    fact("参考图", result.referenceCount > 0 ? `${result.referenceCount} 张` : "无"),
    fact("蒙版", result.hasMask ? "已应用" : "无"),
    fact("LoRA", result.loras?.length > 0 ? `${result.loras.length} 个` : "无"),
    fact("NSFW", result.nsfw === true ? "已标记" : "未标记"),
    fact("空间", result.private === true ? "私密空间" : "公开结果"),
    fact("总用时", `${(Number(result.durationMs) / 1000).toFixed(1)} 秒`),
    ...timingFacts(result),
    fact("创建时间", new Date(result.createdAt).toLocaleString()),
  ].filter((item) => item !== null);
  container.replaceChildren(...facts);
}

export function renderLoras(container, result) {
  const loras = Array.isArray(result.loras) ? result.loras : [];
  container.replaceChildren();
  for (const item of loras) {
    const row = create("div", "viewer-lora");
    row.append(create("span", "", item.label || item.id));
    if (typeof item.trigger === "string" && item.trigger !== "") {
      row.append(create("span", "viewer-lora-trigger", `触发词：${item.trigger}`));
    }
    row.append(create("span", "viewer-lora-strength", `强度 ${Number(item.weight).toFixed(2)}`));
    container.append(row);
  }
  return loras.length > 0;
}

export function renderDetailContent(container, result) {
  const facts = create("dl", "viewer-facts");
  renderFacts(facts, result);

  const prompt = create("section", "viewer-text-block");
  prompt.append(create("h4", "", "提示词"), create("p", "", result.prompt ?? ""));

  const negative = create("section", "viewer-text-block");
  negative.append(create("h4", "", "负向提示词"), create("p", "", result.negativePrompt ?? ""));
  negative.hidden = result.negativePrompt === "";

  const lorasBlock = create("section", "viewer-text-block");
  const loras = create("div", "viewer-loras");
  const hasLoras = renderLoras(loras, result);
  lorasBlock.hidden = !hasLoras;
  lorasBlock.append(create("h4", "", "LoRA"), loras);

  container.replaceChildren(
    facts,
    prompt,
    negative,
    lorasBlock,
    create("span", "viewer-meta", result.id),
  );
}
