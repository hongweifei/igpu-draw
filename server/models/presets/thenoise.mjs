// TheNoise 官方配方：把配方里的模型声明转换成工作台运行方式。
//
// 每个配方描述一组角色（主 DiT、文本编码器、VAE，以及可选的低噪 DiT、
// 音频 VAE、空间上采样器与文本投影）。配方可以离线使用代码库基线，也可以
// 从官方仓库同步到配置目录；权重写入工作台的 thenoise/<配方> 目录。

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { MODEL_DIR } from "../../core/paths.mjs";
import { KNOWN_SOURCES } from "../known-sources.mjs";
import { readThenoiseRecipesSync } from "../thenoise-recipes.mjs";
const ROLE_MAP = {
  main: "dit",
  text_encoder: "textEncoder",
  vae: "vae",
  dit_low: "ditLow",
  audio_vae: "audioVae",
  spatial_upscaler: "spatialUpscaler",
  text_projection: "textProjection",
};
const ROLE_LABELS = {
  main: "DiT",
  text_encoder: "文本编码器",
  vae: "VAE",
  dit_low: "低噪 DiT",
  audio_vae: "音频 VAE",
  spatial_upscaler: "空间上采样器",
  text_projection: "文本投影",
};

function displayName(modelName) {
  return String(modelName ?? "").replace(/^user\./, "").trim();
}

function familyName(name) {
  return name.replace(/-INT8$/i, "").replace(/-KV$/i, "").trim();
}

function promptStyle(name) {
  return /anima|anime|illustrious|pony|noob|cartoon/i.test(name) ? "tags" : "natural";
}

function localModelFiles() {
  const index = new Map();
  const visit = (directory, prefix, depth) => {
    if (depth > 3) {
      return;
    }
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute, relative, depth + 1);
        continue;
      }
      if (!entry.isFile() || !/\.(safetensors|ckpt|pt|pth|gguf)$/i.test(entry.name)) {
        continue;
      }
      if (!index.has(entry.name)) {
        index.set(entry.name, relative);
      }
    }
  };
  visit(MODEL_DIR, "", 0);
  return index;
}

const LOCAL_MODEL_FILES = localModelFiles();

function knownSource(spec) {
  if (spec.repo === null) {
    return null;
  }
  return KNOWN_SOURCES.find(
    (source) => source.repo === spec.repo && source.file === spec.file,
  ) ?? null;
}

function checkpointTarget(file, role, spec) {
  const known = knownSource(spec);
  if (known !== null) {
    return known.path;
  }
  const managed = `thenoise/${path.basename(file, ".json")}/${role}.safetensors`;
  if (existsSync(path.join(MODEL_DIR, managed))) {
    return managed;
  }
  if (spec.file !== null) {
    const local = LOCAL_MODEL_FILES.get(path.basename(spec.file));
    if (local !== undefined) {
      return local;
    }
  }
  return managed;
}

function checkpointSpec(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }
  const match = /^([^:]+):(.+)$/.exec(value);
  if (match === null || /^[A-Za-z]:[\\/]/.test(value)) {
    return { path: value, repo: null, file: null };
  }
  return { path: null, repo: match[1], file: match[2] };
}

function targetFor(file, role, spec) {
  return checkpointTarget(file, role, spec);
}

function sourceFor(item, role, spec) {
  if (spec.repo === null || knownSource(spec) !== null) {
    return null;
  }
  return {
    id: `thenoise-${path.basename(item.file, ".json")}-${role}`,
    label: `${displayName(item.recipe.model_name)} ${ROLE_LABELS[role] ?? role}`,
    path: targetFor(item.file, role, spec),
    repo: spec.repo,
    revision: "main",
    file: spec.file,
    bytes: 0,
    provider: "huggingface",
    thenoiseRole: role,
  };
}

export function thenoiseSources() {
  const sources = [];
  for (const item of readThenoiseRecipesSync()) {
    for (const [role, value] of Object.entries(item.recipe.checkpoints ?? {})) {
      const spec = checkpointSpec(value);
      if (spec === null) {
        continue;
      }
      const source = sourceFor(item, role, spec);
      if (source !== null) {
        sources.push(source);
      }
    }
  }
  return sources;
}

// TheNoise 的运行方式只来自官方配方；没有同步配方时该通道不提供预设。
export function thenoisePresets() {
  return readThenoiseRecipesSync().map(({ file, recipe }) => {
    const name = displayName(recipe.model_name) || path.basename(file, ".json");
    const family = familyName(name);
    const options = recipe.recipe_options ?? {};
    const config = {
      recipe: path.basename(file, ".json"),
      edit: Array.isArray(recipe.labels) && recipe.labels.includes("edit"),
      referenceLimit: Array.isArray(recipe.labels) && recipe.labels.includes("edit") ? 4 : 0,
      width: Number(options.width) || 1024,
      height: Number(options.height) || 1024,
      steps: Number(options.steps) || 20,
      cfgScale: Number(options.cfg_scale) || 7,
      sampler: typeof options.sampler === "string" ? options.sampler : "",
      kvCache: /-KV(?:-|$)/i.test(file),
    };
    for (const [role, value] of Object.entries(recipe.checkpoints ?? {})) {
      const spec = checkpointSpec(value);
      if (spec === null) {
        continue;
      }
      config[ROLE_MAP[role] ?? role] = spec.path ?? targetFor(file, role, spec);
    }
    return {
      id: `thenoise-${path.basename(file, ".json")}`,
      label: `${name}（TheNoise）`,
      note: `TheNoise 官方配方：${name}${recipe.size ? ` · 约 ${recipe.size} GB` : ""}`,
      recipe: "thenoise",
      modelId: `thenoise:${family}`,
      family,
      promptStyle: promptStyle(name),
      steps: config.steps,
      cfgScale: config.cfgScale,
      width: config.width,
      height: config.height,
      sizeMultiple: 8,
      maxSize: Math.max(1024, config.width, config.height),
      channel: "thenoise",
      fixedBatch: true,
      siteBaseModels: [],
      config,
    };
  });
}
