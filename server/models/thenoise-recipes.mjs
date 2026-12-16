// TheNoise 官方配方的本地存储与在线同步。
//
// 配方只保存在配置目录，仓库不携带配方数据；同步从 TheNoise 官方仓库读取
// 最新清单。同步成功后以配置目录的索引为准，官方删除的配方不会继续出现。

import { readFileSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { THENOISE_RECIPES_DIR } from "../core/paths.mjs";
import { fetchTextWithMirrors } from "../downloads/fetch-mirrors.mjs";
import { enqueue } from "../downloads/index.mjs";

const CACHE_DIR = THENOISE_RECIPES_DIR;
const MANIFEST = path.join(CACHE_DIR, "index.json");
const RECIPE_REPO = "lemonade-sdk/thenoise";
const RECIPE_BRANCH = "main";
const FETCH_TIMEOUT_MS = 30000;

async function directoryNames(directory) {
  try {
    return (await readdir(directory)).filter((name) => name.endsWith(".json") && name !== "index.json");
  } catch {
    return [];
  }
}

function readJsonSync(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// 同步版本供模型目录在请求处理中直接读取。
export function readThenoiseRecipesSync() {
  const manifest = readJsonSync(MANIFEST);
  if (manifest === null || !Array.isArray(manifest.files)) {
    return [];
  }
  const names = manifest.files.filter((name) => typeof name === "string" && name.endsWith(".json"));
  const recipes = [];
  for (const name of names) {
    const recipe = readJsonSync(path.join(CACHE_DIR, name));
    if (recipe === null || !Array.isArray(recipe.labels) || !recipe.labels.includes("image")) {
      continue;
    }
    recipes.push({ file: name, recipe });
  }
  recipes.sort((left, right) => left.file.localeCompare(right.file));
  return recipes;
}

function fetchSignal(signal) {
  return signal === undefined
    ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
    : AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]);
}

async function fetchText(url, signal) {
  return await fetchTextWithMirrors(url, {
    headers: { "user-agent": "iGPU Draw" },
    signal: signal === undefined ? undefined : fetchSignal(signal),
    timeoutMs: FETCH_TIMEOUT_MS,
  });
}

async function fetchJson(url, signal) {
  return JSON.parse(await fetchText(url, signal));
}

// 从官方仓库同步图像配方到配置目录；索引最后写入，失败时保留旧索引。
async function syncThenoiseRecipes(ctx = null) {
  ctx?.report?.({ phase: "读取官方仓库", detail: "获取最新配方清单" });
  const treeUrl = `https://api.github.com/repos/${RECIPE_REPO}/git/trees/${RECIPE_BRANCH}?recursive=1`;
  const tree = await fetchJson(treeUrl, ctx?.signal);
  const paths = (tree.tree ?? [])
    .map((entry) => entry.path)
    .filter((entry) => typeof entry === "string" && entry.startsWith("recipes/") && entry.endsWith(".json"));
  if (paths.length === 0) {
    throw new Error("TheNoise 官方仓库没有返回配方文件");
  }
  ctx?.report?.({ phase: "下载配方", received: 0, total: paths.length });

  const recipes = [];
  for (let index = 0; index < paths.length; index += 8) {
    if (ctx?.cancelled === true) {
      throw new Error("配方同步已取消");
    }
    const batch = paths.slice(index, index + 8);
    const loaded = await Promise.all(batch.map(async (recipePath) => {
      const url = `https://raw.githubusercontent.com/${RECIPE_REPO}/${RECIPE_BRANCH}/${recipePath}`;
      const text = await fetchText(url, ctx?.signal);
      let recipe;
      try {
        recipe = JSON.parse(text);
      } catch {
        throw new Error(`官方配方不是有效 JSON：${recipePath}`);
      }
      if (!Array.isArray(recipe.labels) || !recipe.labels.includes("image")) {
        return null;
      }
      return { name: path.basename(recipePath), recipe };
    }));
    recipes.push(...loaded.filter((item) => item !== null));
    ctx?.report?.({
      phase: "下载配方",
      received: Math.min(paths.length, index + batch.length),
      total: paths.length,
      detail: `已读取 ${Math.min(paths.length, index + batch.length)} / ${paths.length} 个文件`,
    });
  }
  if (recipes.length === 0) {
    throw new Error("官方仓库没有图像配方");
  }

  ctx?.report?.({ phase: "写入配方", detail: `${recipes.length} 个图像配方` });
  await mkdir(CACHE_DIR, { recursive: true });
  const names = new Set(recipes.map((item) => item.name));
  for (const name of await directoryNames(CACHE_DIR)) {
    if (!names.has(name)) {
      await rm(path.join(CACHE_DIR, name), { force: true });
    }
  }
  for (const item of recipes) {
    await writeFile(
      path.join(CACHE_DIR, item.name),
      `${JSON.stringify(item.recipe, null, 2)}\n`,
      "utf8",
    );
  }
  const syncedAt = new Date().toISOString();
  await writeFile(
    MANIFEST,
    `${JSON.stringify({ source: `${RECIPE_REPO}@${RECIPE_BRANCH}`, syncedAt, files: [...names].sort() }, null, 2)}\n`,
    "utf8",
  );
  return { count: recipes.length, syncedAt };
}

export function enqueueThenoiseRecipeSync() {
  return enqueue({
    kind: "model",
    subject: "thenoise:recipes",
    label: "TheNoise 官方配方",
    source: `https://github.com/${RECIPE_REPO}`,
    target: CACHE_DIR,
    phase: "排队中",
    replaceFinishedSubject: true,
    pausable: false,
    cancellable: true,
    retryable: true,
    runner: (ctx) => syncThenoiseRecipes(ctx),
  });
}
