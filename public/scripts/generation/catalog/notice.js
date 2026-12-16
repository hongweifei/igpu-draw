// 生成提示：把通道、权重、步数与尺寸限制汇总给用户。
import { el, showNotice } from "../../core/dom.js";
import { currentPreset, state } from "../../core/store.js";
import {
  channelRejection,
  requestFeatures,
  sizeRejection,
  stepRejection,
  weightRejection,
} from "./channels.js";

export function renderNotice() {

  const preset = currentPreset();
  if (preset === null) {
    showNotice("当前没有可用的模型，请确认模型目录中已放置权重文件。", "warn");
    return;
  }
  const weightReason = weightRejection(preset);
  if (weightReason !== "") {
    showNotice(`${preset.label} ${weightReason}。`, "warn");
    return;
  }
  const features = requestFeatures();
  const reason = channelRejection(preset, features);
  if (reason !== "") {
    showNotice(`${preset.label} 走 ${preset.channelLabel} 时${reason}。`, "warn");
    return;
  }
  const stepReason = stepRejection(preset);
  if (stepReason !== "") {
    showNotice(`${preset.label} ${stepReason}。`, "warn");
    return;
  }
  const sizeReason = sizeRejection(preset);
  if (sizeReason !== "") {
    showNotice(`${preset.label} ${sizeReason}。`, "warn");
    return;
  }
  const messages = [];
  if (state.loraChecking) {
    messages.push("正在确认当前模型支持的 LoRA。");
  }
  const size = Math.max(Number(el.width.value), Number(el.height.value));
  if (preset.maxSize !== null && size > preset.maxSize) {
    messages.push(`当前尺寸超出该通道的推荐范围，${preset.maxSize} 以内更快。`);
  }
  if (features.references > 0) {
    messages.push(`本次以 ${features.references} 张参考图参与生成。`);
    if (Number(preset.referenceTokenLimit) > 0) {
      messages.push("参考图会按模型预算自动缩放。");
    }
  }
  if (features.mask) {
    messages.push("局部重绘只使用第一张参考图。");
  }
  if (preset.upscale === true) {
    messages.push("输出为正方形，按最长边放大。");
  }
  if (preset.promptRequired === false) {
    messages.push("该模型不需要提示词。");
  }
  if (preset.channel === "online") {
    messages.push(preset.online?.output === "video" ? "在线视频生成可能需要较长时间。" : "由在线模型生成，参数由供应商接口决定。");
  }
  if (preset.channel === "ryzenai") {
    messages.push("Ryzen AI 按需运行，首次使用会下载官方量化模型。");
  }
  if (preset.fixedSize === true) {
    messages.push(`固定使用 ${preset.width} × ${preset.height}。`);
  }
  showNotice(messages.join(" "));
}
