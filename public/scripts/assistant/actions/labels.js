// 助手动作的人类可读名称与摘要，供对话卡片、状态栏和聊天历史共用。

import { state } from "../../core/store.js";

export const ACTION_LABELS = {
  generate_image: "生成图片",
  write_prompt: "填入提示词",
  set_model: "切换模型",
  set_parameters: "设置生成参数",
  manage_loras: "管理 LoRA",
  manage_references: "管理参考图",
  update_results: "更新内容库结果",
  delete_results: "删除结果",
  use_result: "使用已有结果",
  navigate: "打开界面",
};

export const STATUS_LABELS = {
  running: "执行中",
  ok: "已完成",
  error: "失败",
  awaiting: "等待确认",
  cancelled: "已取消",
};

export function actionLabel(action) {
  return typeof action?.label === "string" && action.label !== ""
    ? action.label
    : ACTION_LABELS[action?.name] ?? action?.name ?? "操作";
}

function presetLabel(id) {
  return state.catalog.presets.find((preset) => preset.id === id)?.label ?? id;
}

function compact(text, maximum = 42) {
  const value = typeof text === "string" ? text.trim().replace(/\s+/g, " ") : "";
  return value.length <= maximum ? value : `${value.slice(0, maximum)}…`;
}

const MODE_LABELS = { generations: "文生图", edits: "图生图", inpaint: "局部重绘" };
const LORA_ACTIONS = { add: "启用", remove: "停用", set_weight: "设置强度", clear: "清空" };
const REFERENCE_ACTIONS = { add: "添加", remove: "移除", move: "调整顺序", clear: "清空" };
const RESULT_ACTIONS = { favorite: "收藏", unfavorite: "取消收藏", private: "移入私密空间", public: "移出私密空间" };
const PURPOSES = { reference: "作参考图", replay: "复用参数", regenerate: "重新生成", upscale: "放大" };
const NAV_TARGETS = {
  create: "创作页",
  library: "内容库",
  workflows: "工作流",
  result: "结果查看器",
  model_site: "模型站点",
  settings: "设置",
  assistant_settings: "助手设置",
};
const TAB_LABELS = { compose: "提示词", params: "参数", loras: "LoRA" };

export function actionDetail(action) {
  const args = action?.arguments ?? {};
  switch (action?.name) {
    case "generate_image":
      return "按当前设置立即生成图片";
    case "write_prompt":
      return "填入画布但不生成";
    case "set_model":
      return `切换到 ${presetLabel(otherId(args.preset_id))}`;
    case "set_parameters": {
      const parts = [];
      if (typeof args.prompt === "string") parts.push("提示词");
      if (typeof args.negative_prompt === "string") parts.push("负向词");
      if (Number.isInteger(args.width) || Number.isInteger(args.height)) {
        parts.push(`尺寸 ${args.width ?? "?"}×${args.height ?? "?"}`);
      }
      if (Number.isInteger(args.steps)) parts.push(`${args.steps} 步`);
      if (Number.isFinite(args.cfg)) parts.push(`CFG ${args.cfg}`);
      if (Number.isInteger(args.seed)) parts.push(`种子 ${args.seed}`);
      if (args.seed_mode === "random") parts.push("随机种子");
      else if (args.seed_mode === "fixed") parts.push("固定种子");
      if (Number.isInteger(args.count)) parts.push(`${args.count} 张`);
      if (typeof args.mode === "string") parts.push(MODE_LABELS[args.mode] ?? args.mode);
      if (typeof args.sampler === "string") parts.push(`采样器 ${args.sampler}`);
      if (typeof args.scheduler === "string") parts.push(`调度器 ${args.scheduler}`);
      if (Number.isFinite(args.strength)) parts.push(`重绘强度 ${args.strength}`);
      return parts.join(" · ") || "修改生成参数";
    }
    case "manage_loras": {
      const verb = LORA_ACTIONS[args.action] ?? args.action ?? "管理";
      if (args.action === "clear") return "清空已选 LoRA";
      const target = compact(args.lora ?? "", 24);
      return [verb, target, Number.isFinite(args.weight) ? `强度 ${Number(args.weight).toFixed(2)}` : ""]
        .filter((item) => item !== "").join(" · ");
    }
    case "manage_references": {
      const verb = REFERENCE_ACTIONS[args.action] ?? args.action ?? "管理";
      if (args.action === "clear") return "清空全部参考图";
      if (args.action === "add") {
        const count = args.source === "candidates"
          ? (Array.isArray(args.candidate_indices) ? args.candidate_indices.length : 0)
          : (Array.isArray(args.result_refs) ? args.result_refs.length : 0);
        return `添加 ${count} 张参考图（${args.source === "candidates" ? "本轮附件" : "内容库结果"}）`;
      }
      if (args.action === "remove") {
        const count = Array.isArray(args.indices) ? args.indices.length : 0;
        return `移除 ${count} 张参考图`;
      }
      if (args.action === "move") return `参考图 ${args.from ?? "?"} → ${args.to ?? "?"}`;
      return verb;
    }
    case "update_results": {
      const count = Array.isArray(args.result_ids) ? args.result_ids.length : 0;
      return `${RESULT_ACTIONS[args.action] ?? args.action} ${count} 张结果`;
    }
    case "delete_results": {
      const count = Array.isArray(args.result_ids) ? args.result_ids.length : 0;
      return `请求删除 ${count} 张结果（需要确认）`;
    }
    case "use_result": {
      const index = Number.isInteger(args.image_index) ? ` #${args.image_index + 1}` : "";
      return `${PURPOSES[args.purpose] ?? args.purpose}：结果 ${compact(args.result_id ?? "", 12)}${index}`;
    }
    case "navigate": {
      const target = NAV_TARGETS[args.target] ?? args.target ?? "界面";
      if (args.target === "settings" && typeof args.section === "string" && args.section !== "") {
        return `打开设置 · ${args.section}`;
      }
      if (args.target === "create" && TAB_LABELS[args.tab] !== undefined) {
        return `打开创作页 · ${TAB_LABELS[args.tab]}`;
      }
      if (args.target === "library" && args.filters !== null && typeof args.filters === "object") {
        const filters = args.filters;
        const bits = [];
        if (typeof filters.query === "string" && filters.query !== "") bits.push(`关键词 ${compact(filters.query, 16)}`);
        if (filters.favorite_only === true) bits.push("仅收藏");
        if (filters.scope === "private") bits.push("私密空间");
        if (typeof filters.channel === "string" && filters.channel !== "") bits.push(`通道 ${filters.channel}`);
        if (typeof filters.date_from === "string" || typeof filters.date_to === "string") {
          bits.push(`${filters.date_from ?? "…"} 至 ${filters.date_to ?? "…"}`);
        }
        if (bits.length > 0) return `打开内容库（${bits.join("，")}）`;
      }
      return `打开${target}`;
    }
    default:
      return "";
  }
}

function otherId(value) {
  return typeof value === "string" ? value : "";
}
