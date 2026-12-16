// AI 帮画的消息发送与流式响应处理。

import { postEventStream } from "../core/api.js";
import { blobToBase64, el, setStatus } from "../core/dom.js";
import { MODES, state } from "../core/store.js";
import { loadOnlineOptions } from "../models/online-options.js";
import { candidateKind, renderCandidates, renderContext, selectedImagePreset, selectedModel } from "./draw-attachments.js";
import { drawState, historyText, persistChat } from "./draw-state.js";
import { clearError, renderChat, showError, updateContextUsage, updateStreaming } from "./draw-view.js";
import { openAssistantSettings } from "./settings.js";
import { assistantConfigured, assistantSettings, assistantSettingsIssue } from "./settings-store.js";

export async function sendMessage(hooks) {
  if (drawState.busy) {
    return;
  }
  const content = el.aiDrawInput.value.trim();
  if (content === "" && drawState.candidates.length === 0) {
    showError("请描述你想画的内容，或添加附件。");
    el.aiDrawInput.focus();
    return;
  }
  if (!assistantConfigured()) {
    try {
      await loadOnlineOptions();
    } catch (error) {
      showError(error.message);
      return;
    }
  }
  const settings = assistantSettings();
  const issue = assistantSettingsIssue(settings);
  if (issue !== null) {
    showError(issue.message);
    openAssistantSettings(issue.message, issue.field);
    return;
  }
  const selected = selectedModel(settings);
  if (selected === null) {
    showError("请选择在线模型。");
    openAssistantSettings("请选择在线模型。");
    return;
  }
  const imagePreset = selectedImagePreset(settings);
  if (imagePreset === null) {
    showError("请选择图像模型。");
    openAssistantSettings("请选择图像模型。", el.assistantImageModel);
    return;
  }
  if (content !== "" && !selected.model.input.includes("text")) {
    showError("当前在线模型未启用文本输入，请只发送图片或视频。");
    el.aiDrawInput.focus();
    return;
  }

  const candidateMedia = drawState.candidates.slice();
  const candidateImages = candidateMedia.filter((item) => candidateKind(item) === "image");
  let media = [];
  try {
    media = await Promise.all(candidateMedia.map(async (item) => ({
      mime: item.file.type,
      data: await blobToBase64(item.file),
    })));
  } catch (error) {
    showError(error.message);
    return;
  }

  clearError();
  const previousMessages = drawState.messages.slice(-40).map((item) => ({
    role: item.role,
    content: historyText(item) || (item.role === "assistant" ? "已生成提示词。" : item.content),
  }));
  drawState.messages.push({ role: "user", content, media: candidateMedia });
  persistChat();
  drawState.candidates = [];
  renderCandidates();
  renderContext();
  el.aiDrawInput.value = "";
  el.aiDrawInput.style.height = "";
  drawState.streaming = { reply: "", reasoning: "", mediaFallback: false, webStatus: null, readStatus: null };
  drawState.busy = true;
  el.aiDrawSend.disabled = true;
  el.aiDrawSend.textContent = "…";
  el.aiDrawSend.title = "正在生成";
  el.aiDrawSend.setAttribute("aria-label", "正在生成");
  renderChat(hooks);
  setStatus("AI 正在生成", "提示词与绘图参数会逐步显示");

  let finished = false;
  let autoResult = null;
  try {
    const loras = state.loras
      .filter((item) => typeof item.trigger === "string" && item.trigger !== "")
      .map((item) => ({ label: item.label, trigger: item.trigger }));
    await postEventStream("/api/assistant/draw/stream", {
      onlineModelId: settings.onlineModelId,
      style: settings.style,
      web: settings.web,
      read: settings.read,
      description: content,
      history: previousMessages,
      media,
      loras,
      context: {
        mode: MODES[state.mode].label,
        width: Number(el.width.value),
        height: Number(el.height.value),
        referenceCount: state.references.length,
        prompt: el.prompt.value.trim(),
        negativePrompt: el.negativePrompt.value.trim(),
      },
    }, (event, data) => {
      if (event === "meta") {
        if (data.context !== undefined) {
          updateContextUsage(data.context);
        }
        if (data.mediaFallback === true && drawState.streaming !== null) {
          drawState.streaming.mediaFallback = true;
          renderContext();
          updateStreaming();
        }
        return;
      }
      if (event === "field") {
        if (drawState.streaming === null) {
          return;
        }
        if (data.field === "reply" && typeof data.value === "string") {
          drawState.streaming.reply = data.value;
          if (data.value !== "") {
            drawState.streaming.webStatus = null;
            drawState.streaming.readStatus = null;
          }
        }
        updateStreaming();
        return;
      }
      if (event === "reasoning") {
        if (drawState.streaming !== null && typeof data.value === "string") {
          drawState.streaming.reasoning = data.value;
          updateStreaming();
        }
        return;
      }
      if (event === "read") {
        if (drawState.streaming !== null) {
          if (data.phase === "running") {
            drawState.streaming.readStatus = `正在读取：${data.path ?? ""}`;
          } else if (data.phase === "done") {
            drawState.streaming.readStatus = `已读取：${data.path ?? ""}`;
          } else if (data.phase === "error") {
            drawState.streaming.readStatus = `读取失败：${data.message ?? ""}`;
          }
          updateStreaming();
        }
        return;
      }
      if (event === "web") {
        if (drawState.streaming !== null) {
          if (data.phase === "running") {
            drawState.streaming.webStatus = data.type === "search"
              ? `正在搜索：${data.query ?? ""}`
              : `正在读取：${data.url ?? ""}`;
          } else if (data.phase === "done") {
            drawState.streaming.webStatus = data.type === "search"
              ? `已搜索：${data.query ?? ""}`
              : `已读取：${data.title || data.url || ""}`;
          } else if (data.phase === "error") {
            drawState.streaming.webStatus = `联网失败：${data.message ?? ""}`;
          }
          updateStreaming();
        }
        return;
      }
      if (event === "done") {
        const result = data;
        result.candidateImages = candidateImages;
        result.candidateCount = candidateImages.length;
        result.candidateMedia = candidateMedia;
        if (result.mediaFallback) {
          renderContext();
        }
        drawState.messages.push({
          role: "assistant",
          content: result.reply || "已生成提示词。",
          result,
        });
        persistChat();
        drawState.streaming = null;
        drawState.streamNodes = null;
        finished = true;
        renderChat(hooks);
        if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
          autoResult = result;
        }
        setStatus("AI 帮画已准备", result.reply || "提示词与图像参数已就绪");
      }
    });
    if (!finished) {
      throw new Error("助手响应流已结束，但没有收到完整结果");
    }
    if (autoResult !== null) {
      const calls = Array.isArray(autoResult.toolCalls) ? autoResult.toolCalls : [];
      const write = calls.find((call) => call.name === "write_prompt");
      if (write !== undefined) {
        hooks.applyToolCall(autoResult, write, { generate: false, close: false });
        renderChat(hooks);
      }
      const generate = calls.find((call) => call.name === "generate_image");
      if (generate !== undefined && assistantSettings().toolMode === "auto") {
        hooks.applyToolCall(autoResult, generate, { generate: true, close: true });
      }
    }
  } catch (error) {
    drawState.streaming = null;
    drawState.streamNodes = null;
    showError(error.message);
    drawState.messages.push({ role: "assistant", content: `生成失败：${error.message}` });
    persistChat();
    renderChat(hooks);
    setStatus("AI 帮画失败", error.message);
  } finally {
    drawState.busy = false;
    el.aiDrawSend.disabled = false;
    el.aiDrawSend.textContent = "↑";
    el.aiDrawSend.title = "发送";
    el.aiDrawSend.setAttribute("aria-label", "发送");
    if (drawState.streaming !== null) {
      drawState.streaming = null;
      renderChat(hooks);
    }
  }
}
