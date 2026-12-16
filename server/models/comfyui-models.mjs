// ComfyUI 模型库：读取 ComfyUI Manager 自带的模型目录，并把条目与组合配方
// 接入统一下载管理器。
//
// ComfyUI Manager 会在安装包与 user/__manager/cache 中保存模型目录；这里优先
// 使用较新的缓存。目录条目按 Manager 给出的保存目录写入 ComfyUI 的模型搜索
// 路径，下载、暂停、重试与进度仍由统一下载管理器负责。LoRA 条目交给 LoRA
// 管理，不在模型库中重复出现。

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { listTasks } from "../downloads/index.mjs";
import { findEngine, locateEngine } from "../engines/registry.mjs";
import { installUrlModel } from "./install.mjs";
import { MODEL_PROFILES } from "./model-profiles.mjs";
import { nunchakuCatalog } from "./nunchaku-catalog.mjs";
import { findModelInRoot, rootById, safeModelPath } from "./roots.mjs";
import { huggingFaceEndpoints, sourceForPath } from "./sources.mjs";

const MODEL_EXTENSIONS = new Set([
  ".safetensors",
  ".ckpt",
  ".pt",
  ".pth",
  ".gguf",
  ".bin",
  ".onnx",
  ".jit",
]);

const TYPE_DIRECTORIES = new Map([
  ["checkpoint", "checkpoints"],
  ["checkpoints", "checkpoints"],
  ["unclip", "checkpoints"],
  ["diffusion_model", "diffusion_models"],
  ["unet", "diffusion_models"],
  ["clip", "text_encoders"],
  ["text_encoders", "text_encoders"],
  ["vae", "vae"],
  ["controlnet", "controlnet"],
  ["t2i-adapter", "controlnet"],
  ["t2i-style", "controlnet"],
  ["clip_vision", "clip_vision"],
  ["upscale", "upscale_models"],
  ["embedding", "embeddings"],
  ["embeddings", "embeddings"],
  ["gligen", "gligen"],
]);

const TYPE_LABELS = new Map([
  ["checkpoint", "检查点"],
  ["checkpoints", "检查点"],
  ["diffusion_model", "扩散模型"],
  ["unet", "扩散模型"],
  ["clip", "文本编码器"],
  ["text_encoders", "文本编码器"],
  ["vae", "VAE"],
  ["controlnet", "ControlNet"],
  ["t2i-adapter", "T2I 适配器"],
  ["t2i-style", "T2I 风格"],
  ["clip_vision", "CLIP 视觉"],
  ["upscale", "放大模型"],
  ["embedding", "嵌入"],
  ["embeddings", "嵌入"],
  ["gligen", "GLIGEN"],
  ["taesd", "预览解码器"],
  ["ip-adapter", "IP-Adapter"],
  ["instantid", "InstantID"],
  ["photomaker", "PhotoMaker"],
  ["pulid", "PuLID"],
  ["animatediff", "AnimateDiff"],
  ["animatediff-pia", "AnimateDiff PIA"],
  ["motion lora", "运动 LoRA"],
  ["face_restore", "人脸修复"],
  ["gfpgan", "GFPGAN"],
  ["codeformer", "CodeFormer"],
  ["insightface", "InsightFace"],
  ["ultralytics", "检测模型"],
  ["sam", "SAM"],
  ["sam2", "SAM 2"],
  ["sam2.1", "SAM 2.1"],
  ["sam3.1", "SAM 3.1"],
  ["depthanything", "Depth Anything"],
  ["depth-pro", "Depth Pro"],
  ["groundingdino", "GroundingDINO"],
  ["ram", "RAM"],
  ["llm", "语言模型"],
  ["blip_model", "BLIP"],
  ["customnet", "CustomNet"],
  ["deepbump", "DeepBump"],
  ["efficient_sam", "EfficientSAM"],
  ["facexlib", "FaceXLib"],
  ["ic-light", "IC-Light"],
  ["instancediffusion", "InstanceDiffusion"],
  ["janus-pro", "Janus Pro"],
  ["model_patch", "模型补丁"],
  ["moge", "MoGe"],
  ["rgt", "RGT"],
  ["seecoder", "SeeCoder"],
  ["zero123", "Zero123"],
]);

const TEMPLATE_TEXT_WORKFLOWS = new Map([
  ["image_moss_image_base_t2i", "template-moss-image-text-to-image.json"],
  ["image_moss_image_t2i", "template-moss-image-text-to-image.json"],
  ["image_z_image", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_int8", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_turbo", "template-z-image-turbo-text-to-image.json"],
  ["image_z_image_turbo_int8", "template-z-image-turbo-text-to-image.json"],
  ["image_flux2_klein_text_to_image", "template-flux2-klein-text-to-image.json"],
]);

const SKIPPED_TYPES = new Set(["lora", "motion lora"]);

const TEMPLATE_TYPE_LABELS = new Map([
  ["checkpoints", "检查点"],
  ["diffusion_models", "扩散模型"],
  ["text_encoders", "文本编码器"],
  ["vae", "VAE"],
  ["loras", "LoRA"],
  ["controlnet", "ControlNet"],
  ["clip_vision", "CLIP 视觉"],
  ["upscale_models", "放大模型"],
  ["audio_encoders", "音频编码器"],
  ["background_removal", "背景移除"],
  ["face_restore", "人脸修复"],
  ["ultralytics", "检测模型"],
  ["sam", "SAM"],
  ["sam2", "SAM 2"],
]);

let managerCache = null;
let templateCache = null;

function textOf(value, maximum = 2000) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function lowerType(value) {
  return textOf(value, 80).toLowerCase();
}

function parseSize(value) {
  const match = /^\s*([\d.]+)\s*(B|KB|MB|GB|TB)\s*$/i.exec(textOf(value, 40));
  if (match === null) {
    return 0;
  }
  const powers = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  return Math.round(Number(match[1]) * powers[match[2].toUpperCase()]);
}

function httpsUrl(value) {
  const text = textOf(value, 4000);
  if (text === "") {
    return null;
  }
  try {
    const parsed = new URL(text);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function directoryOf(value) {
  const text = textOf(value, 500).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (text === "") {
    return null;
  }
  if (text.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  if (text.startsWith("custom_nodes")) {
    return null;
  }
  return text;
}

function relativeTarget(savePath, type, filename) {
  const rawName = textOf(filename, 500).replace(/\\/g, "/");
  const name = path.posix.basename(rawName);
  if (name === "" || name.startsWith(".") || name.includes(":")) {
    return null;
  }
  const extension = path.extname(name).toLowerCase();
  if (!MODEL_EXTENSIONS.has(extension)) {
    return null;
  }
  const rawDirectory = textOf(savePath, 500).replace(/\\/g, "/");
  const directory = rawDirectory === "" || rawDirectory.toLowerCase() === "default"
    ? TYPE_DIRECTORIES.get(type) ?? null
    : directoryOf(rawDirectory);
  if (directory === null) {
    return null;
  }
  return path.posix.join(directory, name);
}

function insideRoot(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function rootView(root) {
  return {
    id: root.id,
    label: root.label,
    directory: root.directory,
    available: root.available,
    primaryExists: root.primaryExists,
    extraPaths: root.extraPaths,
  };
}

function comfyHome(root) {
  const engine = findEngine("comfyui");
  const location = engine === null ? null : locateEngine(engine);
  return location?.directory ?? (root === null ? null : path.dirname(root.directory));
}

function sitePackageDirectories(home) {
  const directories = [];
  const libraryRoots = [
    path.join(home, ".venv", "lib"),
    path.join(home, ".venv", "lib64"),
    path.join(home, "venv", "lib"),
    path.join(home, "venv", "lib64"),
  ];
  for (const libraryRoot of libraryRoots) {
    if (!existsSync(libraryRoot)) {
      continue;
    }
    let entries;
    try {
      entries = readdirSync(libraryRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith("python")) {
        directories.push(path.join(libraryRoot, entry.name, "site-packages"));
      }
    }
  }
  directories.push(
    path.join(home, ".venv", "Lib", "site-packages"),
    path.join(home, "venv", "Lib", "site-packages"),
    path.join(home, "python_embeded", "Lib", "site-packages"),
    path.join(home, "Lib", "site-packages"),
  );
  return [...new Set(directories)];
}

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

function templateRelative(directory, name) {
  const targetDirectory = directoryOf(directory);
  const cleanName = textOf(name, 500).replace(/\\/g, "/").replace(/^\/+/, "");
  if (targetDirectory === null || cleanName === "") {
    return null;
  }
  if (cleanName.split("/").some((part) => part === "" || part === "." || part === "..")) {
    return null;
  }
  if (!MODEL_EXTENSIONS.has(path.extname(cleanName).toLowerCase())) {
    return null;
  }
  return path.posix.join(targetDirectory, cleanName);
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

function readTemplateSource(home) {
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

function managerFiles(home) {
  const files = [];
  const cacheDirectory = path.join(home, "user", "__manager", "cache");
  if (existsSync(cacheDirectory)) {
    let entries;
    try {
      entries = readdirSync(cacheDirectory, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.isFile() && /model-list\.json$/i.test(entry.name)) {
        files.push(path.join(cacheDirectory, entry.name));
      }
    }
  }
  for (const packageDirectory of sitePackageDirectories(home)) {
    files.push(path.join(packageDirectory, "comfyui_manager", "model-list.json"));
  }
  files.push(
    path.join(home, "custom_nodes", "ComfyUI-Manager", "model-list.json"),
    path.join(home, "custom_nodes", "comfyui-manager", "model-list.json"),
  );
  return [...new Set(files)].filter((file) => existsSync(file));
}

function readManagerSource(home) {
  const candidates = [];
  for (const file of managerFiles(home)) {
    try {
      const info = statSync(file);
      if (info.isFile() && info.size > 0) {
        candidates.push({ file, size: info.size, mtimeMs: info.mtimeMs });
      }
    } catch {
      // 目录文件在这期间消失时继续尝试其他候选。
    }
  }
  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);
  let signature = "";
  if (candidates.length > 0) {
    signature = candidates.map((item) => `${item.file}:${item.size}:${item.mtimeMs}`).join("|");
    if (managerCache !== null && managerCache.signature === signature) {
      return managerCache.source;
    }
  }
  for (const candidate of candidates) {
    let payload;
    try {
      payload = JSON.parse(readFileSync(candidate.file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    const models = Array.isArray(payload) ? payload : payload?.models;
    if (!Array.isArray(models)) {
      continue;
    }
    const source = {
      models,
      updatedAt: candidate.mtimeMs,
      file: candidate.file,
    };
    managerCache = { signature, source };
    return source;
  }
  if (managerCache !== null) {
    managerCache = null;
  }
  return null;
}

function catalogFor(root) {
  const home = comfyHome(root);
  const source = home === null ? null : readManagerSource(home);
  const skipped = { lora: 0, snapshot: 0, unsupported: 0, path: 0 };
  const entries = [];
  const seen = new Set();
  if (source !== null) {
    for (const item of source.models) {
      if (item === null || typeof item !== "object") {
        skipped.unsupported += 1;
        continue;
      }
      const type = lowerType(item.type);
      if (SKIPPED_TYPES.has(type)) {
        skipped.lora += 1;
        continue;
      }
      const filename = textOf(item.filename, 500);
      if (filename === "<huggingface>") {
        skipped.snapshot += 1;
        continue;
      }
      const url = httpsUrl(item.url);
      if (url === null) {
        skipped.unsupported += 1;
        continue;
      }
      const relative = relativeTarget(item.save_path, type, filename);
      if (relative === null) {
        skipped.path += 1;
        continue;
      }
      const key = `${relative}\u0000${url}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const found = findModelInRoot(root, relative);
      const name = textOf(item.name, 300) || path.posix.basename(relative);
      const reference = httpsUrl(item.reference);
      const bytes = parseSize(item.size);
      entries.push({
        id: createHash("sha256").update(key).digest("hex").slice(0, 16),
        name,
        type,
        typeLabel: TYPE_LABELS.get(type) ?? (textOf(item.type, 80) || "其他模型"),
        base: textOf(item.base, 160),
        savePath: textOf(item.save_path, 300),
        relative,
        filename: path.posix.basename(relative),
        description: textOf(item.description, 2000),
        size: textOf(item.size, 40),
        bytes,
        url,
        reference: reference ?? "",
        installed: found !== null,
        installedPath: found?.file ?? "",
        installedLabel: found?.label ?? "",
        deletable: found !== null && insideRoot(root.directory, found.file),
        origin: "manager",
        originLabel: "ComfyUI Manager",
        templates: [],
        task: null,
      });
    }
  }
  const managerCount = entries.length;
  const templateSource = home === null ? null : readTemplateSource(home);
  const byKey = new Map(entries.map((entry) => [`${entry.relative}\u0000${entry.url}`, entry]));
  if (templateSource !== null) {
    for (const item of templateSource.models) {
      const key = `${item.relative}\u0000${item.url}`;
      const existing = byKey.get(key);
      if (existing !== undefined) {
        existing.templates = [...new Set([...existing.templates, ...item.templates])];
        if (existing.origin === "template" && item.templateTitle.length > existing.base.length) {
          existing.base = item.templateTitle;
        }
        continue;
      }
      const found = findModelInRoot(root, item.relative);
      const directory = lowerType(item.directory);
      const entry = {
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
      };
      byKey.set(key, entry);
      entries.push(entry);
    }
  }
  let nunchakuCount = 0;
  const existingRelatives = new Set(entries.map((entry) => entry.relative));
  for (const item of nunchakuCatalog()) {
    if (existingRelatives.has(item.relative)) {
      continue;
    }
    existingRelatives.add(item.relative);
    const found = findModelInRoot(root, item.relative);
    entries.push({
      ...item,
      installed: found !== null,
      installedPath: found?.file ?? "",
      installedLabel: found?.label ?? "",
      deletable: found !== null && insideRoot(root.directory, found.file),
    });
    nunchakuCount += 1;
  }
  entries.sort((left, right) => (
    Number(right.installed) - Number(left.installed)
    || left.typeLabel.localeCompare(right.typeLabel, "zh-Hans-CN")
    || left.name.localeCompare(right.name, "zh-Hans-CN")
  ));
  return {
    entries,
    manager: {
      available: source !== null,
      source: "ComfyUI Manager",
      updatedAt: source?.updatedAt ?? 0,
      total: source?.models.length ?? 0,
      catalogCount: managerCount,
      templateCount: templateSource?.models.length ?? 0,
      templateFiles: templateSource?.templateCount ?? 0,
      nunchakuCount,
      totalCount: entries.length,
      skippedLoras: skipped.lora,
      skippedOthers: skipped.snapshot + skipped.unsupported + skipped.path,
    },
  };
}

function taskMap() {
  const tasks = new Map();
  for (const task of listTasks("model")) {
    if (!tasks.has(task.subject)) {
      tasks.set(task.subject, task);
    }
  }
  return tasks;
}

function taskView(task) {
  if (task === undefined || task === null) {
    return null;
  }
  return {
    id: task.id,
    status: task.status,
    phase: task.phase,
    detail: task.detail,
    received: task.received,
    total: task.total,
    percent: task.percent,
    speed: task.speed,
    etaSeconds: task.etaSeconds,
    error: task.error,
    canPause: task.canPause,
    canResume: task.canResume,
    canCancel: task.canCancel,
    canRetry: task.canRetry,
  };
}

function activeTask(tasks, relative) {
  const task = tasks.get(`model:comfyui:${relative}`);
  return task !== undefined && ["queued", "running", "paused"].includes(task.status) ? task : null;
}

function downloadUrls(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return [];
  }
  const urls = [parsed.toString()];
  if (parsed.hostname === "huggingface.co" || parsed.hostname === "hf-mirror.com") {
    const suffix = `${parsed.pathname}${parsed.search}`;
    for (const endpoint of huggingFaceEndpoints()) {
      try {
        const candidate = new URL(`${endpoint}${suffix}`);
        if (candidate.protocol === "https:") {
          urls.push(candidate.toString());
        }
      } catch {
        // 配置的端点不合法时保留其他候选地址。
      }
    }
  }
  if (parsed.hostname === "github.com" || parsed.hostname === "raw.githubusercontent.com") {
    urls.push(`https://ghfast.top/${parsed.toString()}`);
  }
  return [...new Set(urls)];
}

export function comfyuiModelView() {
  let root;
  try {
    root = rootById("comfyui");
  } catch {
    return {
      root: null,
      manager: {
        available: false,
        source: "ComfyUI Manager",
        updatedAt: 0,
        total: 0,
        catalogCount: 0,
        templateCount: 0,
        templateFiles: 0,
        totalCount: 0,
        skippedLoras: 0,
        skippedOthers: 0,
      },
      entries: [],
      error: "没有找到 ComfyUI 模型目录，请先安装或配置 ComfyUI",
    };
  }
  const tasks = taskMap();
  const catalog = catalogFor(root);
  return {
    root: rootView(root),
    manager: catalog.manager,
    entries: catalog.entries.map(({ url, ...entry }) => ({
      ...entry,
      task: entry.installed ? null : taskView(tasks.get(`model:comfyui:${entry.relative}`)),
    })),
  };
}

function companionView(root, model, sourceId = null) {
  const found = findModelInRoot(root, model.relative);
  return {
    relative: model.relative,
    loader: model.relative.split("/").slice(1).join("/"),
    name: model.name,
    directory: lowerType(model.directory),
    installed: found !== null,
    installedPath: found?.file ?? "",
    sourceId: sourceId ?? sourceForPath(model.relative)?.id ?? null,
  };
}

function profileGroups(root, target) {
  const groups = [];
  for (const profile of MODEL_PROFILES) {
    if (!profile.pattern.test(target)) {
      continue;
    }
    const models = profile.companions.map((item) =>
      companionView(root, {
        relative: item.relative,
        name: item.name,
        directory: item.directory,
      }, item.sourceId ?? null));
    const roleView = (role) => {
      const index = profile.companions.findIndex((item) => item.role === role);
      return index === -1 ? null : models[index];
    };
    groups.push({
      title: profile.title,
      tutorialUrl: profile.tutorialUrl ?? null,
      models,
      clip: roleView("CLIP"),
      vae: roleView("VAE"),
      loras: [],
      defaults: profile.defaults,
      textWorkflow: profile.workflow,
      referenceWorkflow: profile.referenceWorkflow,
      inpaintWorkflow: profile.inpaintWorkflow,
      guide: profile.guide ?? null,
      ready: models.every((item) => item.installed),
    });
  }
  return groups;
}

// 组件接入建议：查找所选模型文件所属的 ComfyUI 工作流模板，并列出同模板的
// CLIP、VAE 与 LoRA 文件，供“从模型文件接入”表单自动匹配。
export function comfyuiCompanions(relative) {
  const root = rootById("comfyui");
  const { relative: target } = safeModelPath(root, relative, { allowLora: true });
  const home = comfyHome(root);
  if (home === null) {
    return { relative: target, groups: [] };
  }
  const source = readTemplateSource(home);
  const groups = profileGroups(root, target);
  for (const template of source.templates) {
    if (!template.models.some((model) => model.relative === target)) {
      continue;
    }
    const models = template.models.map((model) => companionView(root, model));
    const clips = models.filter((model) => ["text_encoders", "clip"].includes(model.directory));
    const vaes = models.filter((model) => model.directory === "vae");
    const loras = models.filter((model) => model.directory === "loras");
    const clip = clips[0] ?? null;
    const vae = vaes[0] ?? null;
    groups.push({
      title: template.title,
      tutorialUrl: template.tutorialUrl,
      models,
      clip,
      vae,
      loras,
      defaults: template.defaults ?? {},
      textWorkflow: template.textWorkflow ?? null,
      ready: clip !== null && vae !== null && clip.installed && vae.installed,
    });
  }
  return { relative: target, groups };
}

export function comfyuiDownloadTarget(input = {}) {
  let root;
  try {
    root = rootById("comfyui");
  } catch {
    return null;
  }
  const id = typeof input.id === "string" ? input.id : "";
  if (id === "") {
    return null;
  }
  const entry = catalogFor(root).entries.find((item) => item.id === id);
  if (entry === undefined) {
    return null;
  }
  return {
    kind: "model",
    id: entry.id,
    title: `ComfyUI 模型 · ${entry.name}`,
    detail: `${entry.typeLabel} · ${entry.relative}`,
  };
}

export function installComfyuiModel(input = {}) {
  const root = rootById("comfyui");
  const tasks = taskMap();
  const id = typeof input.id === "string" ? input.id : "";
  if (id === "") {
    throw new Error("缺少 ComfyUI 模型标识");
  }
  const entry = catalogFor(root).entries.find((item) => item.id === id);
  if (entry === undefined) {
    throw new Error("未知的 ComfyUI 模型");
  }
  if (entry.installed) {
    throw new Error(`模型已安装：${entry.relative}`);
  }
  const active = activeTask(tasks, entry.relative);
  if (active !== null) {
    return { tasks: [active] };
  }
  const urls = downloadUrls(entry.url);
  const task = installUrlModel({
    root: "comfyui",
    path: entry.relative,
    urls,
    allowLora: entry.relative.startsWith("loras/"),
    label: `ComfyUI 模型 · ${entry.name}`,
    source: entry.originLabel,
    meta: {
      comfyuiId: entry.id,
      comfyuiType: entry.type,
      comfyuiBase: entry.base,
    },
  });
  return { tasks: [task] };
}
