// ComfyUI 工作流模板目录：读取模板 JSON，收集模型依赖与生成参数默认值。
//
// 模板来自 comfyui_workflow_templates(_json) 包；索引提供标题与教程地址，
// 模板本体给出模型下载地址、保存目录与采样默认值。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { findModelInRoot } from "../roots.mjs";
import { cleanText as textOf } from "../../core/util.mjs";
import { httpsUrl, insideRoot, lowerType, templateRelative } from "./paths.mjs";
import { sitePackageDirectories } from "./source.mjs";
import { TEMPLATE_TYPE_LABELS } from "./types.mjs";

const TEMPLATE_TEXT_WORKFLOWS = new Map([
  ["image_moss_image_base_t2i", "template-moss-image-text-to-image.json"],
  ["image_moss_image_t2i", "template-moss-image-text-to-image.json"],
  ["image_z_image", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_int8", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_turbo", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_turbo_int8", "template-z-image-turbo-text-to-image.json"],
  ["image_flux2_klein_text_to_image", "template-flux2-klein-text-to-image.json"],
  ["image_flux1_dev", "component-flux1-text-to-image.json"],
  ["image_flux1_schnell", "component-flux1-text-to-image.json"],
  ["image_flux_dev", "component-flux1-text-to-image.json"],
  ["image_flux_schnell", "component-flux1-text-to-image.json"],
  ["image_qwen_image", "component-qwen-image-text-to-image.json"],
]);

let templateCache = null;

function templateDirectories(home) {
  const directories = [];
  for (const packageDirectory of sitePackageDirectories(home)) {
    directories.push(
      path.join(packageDirectory, "comfyui_workflow_templates_json", "templates"),
      path.join(packageDirectory, "comfyui_workflow_templates", "templates"),
    );
  }
  const seen = new Set();
  return [...new Set(directories)].filter((directory) => {
    if (!existsSync(directory)) {
      return false;
    }
    let real = directory;
    try {
      real = realpathSync(directory);
    } catch {
      // 路径不可解析时按原路径去重。
    }
    if (seen.has(real)) {
      return false;
    }
    seen.add(real);
    return true;
  });
}

function plausibleInteger(value, minimum, maximum) {
  const number = Number(value);
  return Number.isInteger(number) && number >= minimum && number <= maximum;
}

function plausibleNumber(value, minimum, maximum) {
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum;
}

function templateDefaults(payload) {
  const defaults = {};
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item);
      }
      return;
    }
    if (value === null || typeof value !== "object") {
      return;
    }
    const widgets = Array.isArray(value.widgets_values) ? value.widgets_values : null;
    if (widgets !== null) {
      if (value.type === "KSampler") {
        if (defaults.steps === undefined && plausibleInteger(widgets[2], 1, 100)) {
          defaults.steps = Number(widgets[2]);
        }
        if (defaults.cfgScale === undefined && plausibleNumber(widgets[3], 0, 20)) {
          defaults.cfgScale = Number(widgets[3]);
        }
      }
      if (value.type === "Flux2Scheduler") {
        if (defaults.steps === undefined && plausibleInteger(widgets[0], 1, 100)) {
          defaults.steps = Number(widgets[0]);
        }
        if (defaults.width === undefined && plausibleInteger(widgets[1], 64, 4096)) {
          defaults.width = Number(widgets[1]);
        }
        if (defaults.height === undefined && plausibleInteger(widgets[2], 64, 4096)) {
          defaults.height = Number(widgets[2]);
        }
      }
      if (value.type === "CFGGuider" && defaults.cfgScale === undefined) {
        if (plausibleNumber(widgets[0], 0, 20)) {
          defaults.cfgScale = Number(widgets[0]);
        }
      }
      if (
        ["EmptyLatentImage", "EmptySD3LatentImage", "EmptyFlux2LatentImage"].includes(value.type)
      ) {
        if (defaults.latentType === undefined) {
          defaults.latentType = value.type;
        }
        if (defaults.width === undefined && plausibleInteger(widgets[0], 64, 4096)) {
          defaults.width = Number(widgets[0]);
        }
        if (defaults.height === undefined && plausibleInteger(widgets[1], 64, 4096)) {
          defaults.height = Number(widgets[1]);
        }
      }
      if (
        value.type === "CLIPLoader"
        && defaults.clipType === undefined
        && typeof widgets[1] === "string"
        && /^[A-Za-z0-9_]+$/.test(widgets[1])
      ) {
        defaults.clipType = widgets[1];
      }
      if (value.type === "ResolutionSelector" && defaults.sizeMultiple === undefined) {
        if (plausibleInteger(widgets[2], 1, 128)) {
          defaults.sizeMultiple = Number(widgets[2]);
        }
      }
    }
    for (const child of Object.values(value)) {
      visit(child);
    }
  };
  visit(payload);
  return defaults;
}

function collectTemplateModels(value, result) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTemplateModels(item, result);
    }
    return;
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value.models)) {
    for (const model of value.models) {
      if (
        model !== null
        && typeof model === "object"
        && typeof model.url === "string"
        && typeof model.name === "string"
        && typeof model.directory === "string"
      ) {
        result.push(model);
      }
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (key !== "models") {
      collectTemplateModels(child, result);
    }
  }
}

function collectTemplateIndex(value, index) {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectTemplateIndex(item, index);
    }
    return;
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (typeof value.name === "string" && typeof value.title === "string") {
    index.set(value.name, value);
  }
  for (const child of Object.values(value)) {
    collectTemplateIndex(child, index);
  }
}

function templateIndex(directories) {
  const index = new Map();
  for (const directory of directories) {
    for (const name of ["index.zh.json", "index.json"]) {
      const file = path.join(directory, name);
      if (!existsSync(file)) {
        continue;
      }
      try {
        const payload = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        collectTemplateIndex(payload, index);
        break;
      } catch {
        // 模板索引不可用时仍按文件名读取模板。
      }
    }
  }
  return index;
}

export function readTemplateSource(home) {
  const directories = templateDirectories(home);
  const files = [];
  for (const directory of directories) {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".json") && !/^index/i.test(entry.name)) {
        files.push({ directory, file: path.join(directory, entry.name), name: entry.name });
      }
    }
  }
  let signature = "";
  for (const directory of directories) {
    try {
      signature += `${directory}:${statSync(directory).mtimeMs}|`;
    } catch {
      signature += `${directory}:0|`;
    }
  }
  if (templateCache !== null && templateCache.signature === signature) {
    return templateCache.source;
  }
  const index = templateIndex(directories);
  const models = new Map();
  const templates = [];
  const templateSignatures = new Set();
  let templateCount = 0;
  for (const item of files) {
    let payload;
    try {
      payload = JSON.parse(readFileSync(item.file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    const stem = item.name.slice(0, -".json".length);
    const meta = index.get(stem) ?? {};
    const title = textOf(meta.title, 200) || stem;
    const tutorial = httpsUrl(meta.tutorialUrl);
    const found = [];
    collectTemplateModels(payload, found);
    const groupModels = [];
    const groupSeen = new Set();
    for (const model of found) {
      const url = httpsUrl(model.url);
      const relative = templateRelative(model.directory, model.name);
      if (url === null || relative === null || groupSeen.has(relative)) {
        continue;
      }
      groupSeen.add(relative);
      const directory = textOf(model.directory, 120);
      groupModels.push({
        relative,
        name: path.posix.basename(relative),
        directory,
      });
      const key = `${relative}\u0000${url}`;
      const existing = models.get(key);
      if (existing !== undefined) {
        if (!existing.templates.includes(title)) {
          existing.templates.push(title);
        }
        if (existing.reference === "") {
          existing.reference = tutorial ?? "";
        }
        continue;
      }
      models.set(key, {
        url,
        relative,
        name: path.posix.basename(relative),
        directory,
        templateTitle: title,
        templates: [title],
        reference: tutorial ?? "",
      });
    }
    if (groupModels.length > 0) {
      const defaults = templateDefaults(payload);
      const signature = JSON.stringify({
        title,
        models: groupModels.map((model) => model.relative).sort(),
        defaults,
      });
      if (!templateSignatures.has(signature)) {
        templateSignatures.add(signature);
        templateCount += 1;
        templates.push({
          title,
          tutorialUrl: tutorial ?? "",
          models: groupModels,
          defaults,
          textWorkflow: TEMPLATE_TEXT_WORKFLOWS.get(stem) ?? null,
        });
      }
    }
  }
  const source = {
    models: [...models.values()],
    templates,
    templateCount,
    updatedAt: Date.now(),
  };
  templateCache = { signature, source };
  return source;
}

// 把模板依赖转换成模型库条目；同目录同名文件只保留一条。
export function templateEntries(root, source) {
  const entries = [];
  for (const item of source.models) {
    const found = findModelInRoot(root, item.relative);
    const directory = lowerType(item.directory);
    const key = `${item.relative}\u0000${item.url}`;
    entries.push({
      key,
      id: createHash("sha256").update(key).digest("hex").slice(0, 16),
      name: item.name,
      type: directory,
      typeLabel: TEMPLATE_TYPE_LABELS.get(directory) ?? (textOf(directory, 80) || "工作流依赖"),
      base: item.templateTitle,
      savePath: directory,
      relative: item.relative,
      filename: path.posix.basename(item.relative),
      description: `ComfyUI 工作流模板：${item.templates.join("、")}`,
      size: "",
      bytes: 0,
      url: item.url,
      reference: item.reference,
      installed: found !== null,
      installedPath: found?.file ?? "",
      installedLabel: found?.label ?? "",
      deletable: !directory.startsWith("loras") && found !== null && insideRoot(root.directory, found.file),
      origin: "template",
      originLabel: "工作流模板",
      templates: item.templates,
      task: null,
    });
  }
  return entries;
}
