// 本地运行方式卡片：把模型清单条目转换成统一卡片视图。

import { postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { openEnginePanel } from "../engines/index.js";
import { loadModelById } from "../generation/generator/run.js";
import { unloadAll as unloadModels } from "../generation/status.js";
import { state } from "../core/store.js";
import { showToast } from "../core/toast.js";
import { deleteCustomPreset, openCustomEditor } from "./custom/editor.js";
import { buildRequirement } from "./install/shared.js";
import { buildModelCard } from "./card.js";
import { openModelSettings } from "./settings.js";
import { hideModelManager, statusText, variantLabel } from "./shared.js";
import { modelState } from "./state.js";
import { isAdmin } from "../core/session.js";
import { submitDownloadRequest } from "../core/requests.js";

const requestedOpenvino = new Set();

function presetLoaded(preset) {
  const entry = modelState.baseView?.loaded?.[preset.channel];
  return entry !== undefined && entry.presetId === preset.id;
}

function loadPreset(preset) {
  if (state.busy) {
    statusText("当前有作业正在运行，结束或停止后再装载模型");
    return;
  }
  hideModelManager();
  setStatus("正在装载模型", preset.label);
  loadModelById(preset.id, preset.channel).catch((error) => {
    setStatus("装载失败", error.message);
    showToast("装载失败", { detail: error.message, kind: "error" });
  });
}

function unloadPreset(preset, button) {
  if (state.busy) {
    statusText("当前有作业正在运行，结束或停止后再卸载模型");
    return;
  }
  button.disabled = true;
  setStatus("正在卸载模型", preset.label);
  unloadModels(preset.channel)
    .then(() => {
      setStatus("模型已卸载", preset.label);
      return document.dispatchEvent(new CustomEvent("model-base-stale"));
    })
    .catch((error) => {
      button.disabled = false;
      setStatus("卸载失败", error.message);
      showToast("卸载失败", { detail: error.message, kind: "error" });
    });
}

function syncOpenvino(preset, button) {
  const convert = preset.openvino.mode === "convert";
  const action = convert ? "转换" : "下载";
  button.disabled = true;
  statusText(`正在${action} OpenVINO 模型：${preset.label}`);
  postJson("/api/models/openvino/install", { id: preset.openvino.catalogId })
    .then((task) => {
      statusText(`OpenVINO 模型已加入下载管理器 · ${task.phase}`);
      setStatus(`OpenVINO 模型${action}中`, preset.label);
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`OpenVINO 模型${action}失败：${error.message}`);
      showToast(`OpenVINO 模型${action}失败`, { detail: error.message, kind: "error" });
    });
}

function deleteOpenvino(preset, button) {
  const confirmed = window.confirm(
    `删除 OpenVINO 模型？\n\n${preset.label}\n\n只删除本地 IR 模型目录，不会删除其他模型或配置。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  postJson("/api/models/openvino/delete", { id: preset.openvino.catalogId })
    .then(() => {
      statusText(`已删除 OpenVINO 模型：${preset.label}`);
      setStatus("OpenVINO 模型已删除", preset.label);
      document.dispatchEvent(new CustomEvent("model-base-stale"));
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`OpenVINO 模型删除失败：${error.message}`);
      showToast("OpenVINO 模型删除失败", { detail: error.message, kind: "error" });
    });
}

async function requestOpenvino(preset, button) {
  button.disabled = true;
  button.textContent = "提交中…";
  try {
    await submitDownloadRequest({
      kind: "model",
      action: "openvino",
      payload: { id: preset.openvino.catalogId, label: preset.label },
    });
    requestedOpenvino.add(preset.openvino.catalogId);
    button.textContent = "已提交申请";
    statusText(`下载申请已提交：${preset.label}`);
    setStatus("OpenVINO 模型下载申请已提交", preset.label);
  } catch (error) {
    button.disabled = false;
    button.textContent = preset.openvino.mode === "convert" ? "申请转换" : "申请下载";
    statusText(error.message);
    setStatus("OpenVINO 模型下载申请未提交", error.message);
  }
}

function statusFor(preset) {
  if (preset.platformSupported === false) {
    return { text: "当前平台不可用", kind: "missing" };
  }
  if (presetLoaded(preset)) {
    return { text: "已装载", kind: "ready" };
  }
  if (preset.npu === true && preset.weightsReady !== true) {
    return { text: "权重缺失", kind: "missing" };
  }
  const missing = preset.requirements.filter((item) => !item.present).length;
  if (preset.openvino?.installable === true && missing > 0) {
    return { text: preset.openvino.mode === "convert" ? "未转换" : "未安装", kind: "missing" };
  }
  if (preset.npu !== true && preset.rootAvailable !== true) {
    return { text: "目录缺失", kind: "missing" };
  }
  if (missing > 0) {
    return { text: `缺少 ${missing} 个`, kind: "missing" };
  }
  return { text: "就绪", kind: "ready" };
}

function factsFor(preset) {
  const facts = [];
  const steps = Number(preset.steps);
  const width = Number(preset.width);
  const height = Number(preset.height);
  if (Number.isFinite(steps) && steps > 0) {
    facts.push(`${steps} 步`);
  }
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    facts.push(`${width} × ${height}`);
  }
  if (Number(preset.referenceLimit) > 0) {
    facts.push(`参考图 ${preset.referenceLimit} 张`);
  }
  if (Number(preset.loraLimit) > 0) {
    facts.push(`${preset.loraLimit} 个 LoRA`);
  }
  return facts;
}

function recipeAction(preset, sources) {
  const missing = preset.requirements.filter(
    (item) => !item.present && item.sourceId !== null && sources.get(item.sourceId) !== undefined,
  );
  if (preset.channel !== "thenoise" || missing.length === 0) {
    return null;
  }
  return {
    label: `下载整套配方（${missing.length} 个文件）`,
    className: "ghost tiny",
    adminOnly: true,
    onClick: async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      let added = 0;
      for (const requirement of missing) {
        const source = sources.get(requirement.sourceId);
        try {
          await postJson("/api/models/install", { id: source.id, root: requirement.root });
          added += 1;
        } catch (error) {
          statusText(`配方下载失败：${error.message}`);
          showToast("配方下载失败", { detail: error.message, kind: "error" });
          break;
        }
      }
      if (added > 0) {
        statusText(`整套配方已加入下载管理器（${added} 个文件）`);
        setStatus("配方模型已加入下载管理器", preset.label);
        setTimeout(() => {
          document.dispatchEvent(new CustomEvent("model-base-stale"));
        }, 1500);
      }
      button.disabled = false;
    },
  };
}

function actionsFor(preset, sources) {
  const actions = [];
  if (preset.platformSupported === false) {
    return actions;
  }
  if (presetLoaded(preset)) {
    actions.push({
      label: "卸载",
      adminOnly: true,
      onClick: (event) => unloadPreset(preset, event.currentTarget),
    });
  } else if (preset.npu === true && preset.weightsReady !== true) {
    actions.push({
      label: "准备权重",
      primary: true,
      adminOnly: true,
      onClick: () => {
        hideModelManager();
        void openEnginePanel();
      },
    });
  } else if (preset.ready === true) {
    actions.push({
      label: "装载",
      primary: true,
      adminOnly: true,
      onClick: () => loadPreset(preset),
    });
  }
  if (preset.channel === "comfyui" && preset.rootAvailable !== true) {
    actions.push({
      label: "设置路径",
      primary: true,
      adminOnly: true,
      onClick: () => {
        hideModelManager();
        void openEnginePanel();
      },
    });
  }
  if (preset.openvino?.installable === true) {
    if (preset.ready === true) {
      actions.push({
        label: "删除",
        className: "ghost tiny danger-text",
        adminOnly: true,
        onClick: (event) => deleteOpenvino(preset, event.currentTarget),
      });
    } else if (isAdmin()) {
      actions.push({
        label: preset.openvino.mode === "convert" ? "转换安装" : "下载模型",
        primary: true,
        adminOnly: true,
        onClick: (event) => syncOpenvino(preset, event.currentTarget),
      });
    } else if (!requestedOpenvino.has(preset.openvino.catalogId)) {
      actions.push({
        label: preset.openvino.mode === "convert" ? "申请转换" : "申请下载",
        primary: true,
        onClick: (event) => requestOpenvino(preset, event.currentTarget),
      });
    } else {
      actions.push({
        label: "已提交申请",
        primary: true,
        disabled: true,
      });
    }
  }
  if (preset.custom === true) {
    actions.push({
      label: "编辑",
      onClick: () => void openCustomEditor(preset.id),
    });
    actions.push({
      label: "删除",
      className: "ghost tiny danger-text",
      onClick: () => void deleteCustomPreset(preset),
    });
  }
  const recipe = recipeAction(preset, sources);
  if (recipe !== null) {
    actions.push(recipe);
  }
  actions.push({
    label: "参数",
    onClick: () => openModelSettings(preset.id, preset),
  });
  return actions;
}

export function buildPresetCard(preset, sources, modelLabel, options = {}) {
  const variant = variantLabel(preset);
  const base = preset.modelLabel ?? modelLabel;
  const title = options.flat === true
    ? base
    : (variant !== "" && variant !== base ? variant : "默认运行方式");
  const variantText = options.flat === true && variant !== "" && variant !== base ? variant : "";
  const supported = preset.platformSupported !== false;
  const details = supported
    ? preset.requirements
      .filter((item) => !(item.managed === true && item.present !== true))
      .map((item) => buildRequirement(item, sources))
    : [];
  return buildModelCard({
    flat: options.flat === true,
    title,
    variant: variantText,
    badges: [
      { text: preset.channelLabel, kind: "channel" },
      { text: preset.rootLabel, kind: "used" },
      ...(preset.custom === true ? [{ text: "自定义", kind: "custom" }] : []),
    ],
    status: statusFor(preset),
    note: supported ? preset.note : "当前平台不提供该引擎的运行时，模型会从选择器中隐藏。",
    facts: factsFor(preset),
    details,
    actions: actionsFor(preset, sources).filter((action) => !action.adminOnly || isAdmin()),
  });
}
