// Ryzen AI：AMD NPU 官方 GenAI-SD 的按需生成通道。
//
// GenAI-SD 是命令行推理程序，一次生成启动一个 Python 进程；模型由官方工具
// 下载并缓存在工作台配置目录，模型页签负责下载、续传与删除。进程退出后
// NPU 内存立即释放，因此这个通道没有常驻服务、装载与卸载，引擎面板只展示
// 安装位置与版本。
//
// 支持文生图、FLUX.2 Klein 的参考图编辑与 Segmind-Vega 的图生图；
// 停止作业时结束整棵进程树，避免 Python 子进程继续占用 NPU。

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, RYZENAI_CA_PATH, TMP_DIR } from "../core/paths.mjs";
import { ryzenaiModelsRoot } from "../core/runtime-settings.mjs";
import { requireEngine } from "../engines/registry.mjs";
import { ryzenAiEnvironment } from "../engines/ryzenai.mjs";
import { killTree } from "../engines/processes.mjs";
import * as vigenflow from "./vigenflow.mjs";

export const channel = "ryzenai";
export const engineId = "ryzenai";

const TMP_ROOT = path.join(TMP_DIR, "ryzenai");
const CA_BUNDLE = RYZENAI_CA_PATH;
const CA_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const LOG_LIMIT = 12000;
const DOWNLOAD_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "ryzenai_download.py");

const installStates = new Map();
let installProcess = null;
let installPresetId = null;

let activeProcess = null;
let activePresetId = null;

export function stop() {
  if (activeProcess !== null) {
    killTree(activeProcess.pid);
    activeProcess = null;
  }
  activePresetId = null;
  if (installProcess !== null) {
    killTree(installProcess.pid);
    installProcess = null;
  }
  if (installPresetId !== null) {
    const state = installStates.get(installPresetId);
    if (state !== undefined && state.running) {
      state.running = false;
      state.phase = "已取消";
      state.cancelled = true;
    }
  }
  installPresetId = null;
}

export async function unload() {
  stop();
}

export async function runtime() {
  return { running: activeProcess !== null, presetId: activePresetId };
}

export async function start() {
  throw new Error("Ryzen AI 按需运行，生成结束后进程自动退出");
}

export async function load() {
  throw new Error("Ryzen AI 按需运行，无需装载模型");
}

function modelsRoot() {
  return ryzenaiModelsRoot();
}

function environment() {
  const installDir = requireEngine(engineId);
  const resolved = ryzenAiEnvironment(installDir);
  if (resolved.python === null || !existsSync(resolved.python)) {
    throw new Error(`Ryzen AI 的 Python 环境缺失：${installDir} 同级需要 ryzen-ai-<版本>/Scripts/python.exe`);
  }
  if (!existsSync(resolved.runEntry)) {
    throw new Error(`Ryzen AI 缺少 GenAI-SD 入口：${resolved.runEntry}`);
  }
  return resolved;
}

// Python 的 certifi 证书库不包含 Windows 根证书。企业代理或系统补充的根证书
// 需要导出成 PEM，httpx 与 requests 才会信任 Hugging Face 的下载地址。
function windowsCaBundle() {
  if (process.platform !== "win32") {
    return null;
  }
  try {
    const info = statSync(CA_BUNDLE);
    if (info.size > 0 && Date.now() - info.mtimeMs < CA_MAX_AGE_MS) {
      return CA_BUNDLE;
    }
  } catch {
    // 没有缓存时重新导出一份。
  }
  mkdirSync(DATA_DIR, { recursive: true });
  const escaped = CA_BUNDLE.replace(/'/g, "''");
  const script = [
    "$builder = [System.Text.StringBuilder]::new()",
    "foreach ($location in @('LocalMachine', 'CurrentUser')) { $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', $location); $store.Open('ReadOnly'); foreach ($cert in $store.Certificates) { [void]$builder.AppendLine('-----BEGIN CERTIFICATE-----'); [void]$builder.AppendLine([Convert]::ToBase64String($cert.RawData, [Base64FormattingOptions]::InsertLineBreaks)); [void]$builder.AppendLine('-----END CERTIFICATE-----') }; $store.Close() }",
    `[IO.File]::WriteAllText('${escaped}', $builder.ToString(), [Text.Encoding]::ASCII)`,
  ].join("; ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 20000,
  });
  if (result.status !== 0) {
    return null;
  }
  try {
    return statSync(CA_BUNDLE).size > 0 ? CA_BUNDLE : null;
  } catch {
    return null;
  }
}

function processEnvironment(install) {
  const env = {
    ...process.env,
    RYZEN_AI_INSTALLATION_PATH: install.installDir,
    VIRTUAL_ENV: install.venv,
    PATH: `${path.join(install.venv, "Scripts")}${path.delimiter}${process.env.PATH ?? ""}`,
    PYTHONIOENCODING: "utf-8",
    PYTHONUNBUFFERED: "1",
    RYZENAI_GENAI_SD_MODELS_ROOT: modelsRoot(),
  };
  delete env.PYTHONHOME;
  const caBundle = windowsCaBundle();
  if (caBundle !== null) {
    env.SSL_CERT_FILE = caBundle;
    env.REQUESTS_CA_BUNDLE = caBundle;
    env.CURL_CA_BUNDLE = caBundle;
  }
  mkdirSync(modelsRoot(), { recursive: true });
  return env;
}

function cacheMetrics(directory) {
  const metrics = { bytes: 0, metadata: 0, payload: false };
  const visit = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      let info;
      try {
        info = statSync(full);
      } catch {
        continue;
      }
      metrics.bytes += info.size;
      if (entry.name.endsWith(".metadata") && full.includes(`${path.sep}.cache${path.sep}huggingface${path.sep}download`)) {
        metrics.metadata += 1;
      }
      const extension = path.extname(entry.name).toLowerCase();
      if ((extension === ".onnx" || extension === ".safetensors") && info.size > 1024 * 1024) {
        metrics.payload = true;
      }
    }
  };
  visit(directory);
  return metrics;
}

function snapshotFileCount(directory) {
  const trees = path.join(directory, ".cache", "huggingface", "trees");
  let count = 0;
  let entries;
  try {
    entries = readdirSync(trees, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(path.join(trees, entry.name), "utf8"));
      const files = parsed.files;
      if (files !== null && typeof files === "object") {
        count = Math.max(count, Object.keys(files).length);
      }
    } catch {
      // 损坏的树文件不参与完整性判断。
    }
  }
  return count;
}

export function modelCacheStatus(preset) {
  const modelId = preset.config.modelId;
  const directory = path.join(modelsRoot(), modelId.replace("/", "_"));
  const exists = existsSync(directory);
  const metrics = exists ? cacheMetrics(directory) : { bytes: 0, metadata: 0, payload: false };
  const files = exists ? snapshotFileCount(directory) : 0;
  const installed = exists && (files > 0 ? metrics.metadata >= files : metrics.payload);
  return {
    id: preset.id,
    label: preset.label,
    repo: modelId,
    directory,
    installed,
    partial: exists && !installed,
    files,
    downloadedFiles: metrics.metadata,
    bytes: metrics.bytes,
  };
}

export function modelInstallStates() {
  return Object.fromEntries([...installStates.entries()].map(([id, state]) => [id, { ...state }]));
}

export function cancelModelInstall(id) {
  const state = installStates.get(id);
  if (state === undefined || !state.running) {
    throw new Error("该模型没有正在进行的下载");
  }
  if (installProcess !== null && installPresetId === id) {
    killTree(installProcess.pid);
    installProcess = null;
    installPresetId = null;
  }
  state.running = false;
  state.cancelled = true;
  state.phase = "已取消";
  state.finished = Date.now();
  return { ...state };
}

export function startModelInstall(preset, options = {}) {
  if (activeProcess !== null) {
    throw new Error("Ryzen AI 正在生成，结束作业后再下载模型");
  }
  if (installProcess !== null) {
    throw new Error("已有 Ryzen AI 模型正在下载");
  }
  const current = modelCacheStatus(preset);
  if (current.installed && options.repair !== true) {
    return { ...current, install: null };
  }
  const install = environment();
  mkdirSync(modelsRoot(), { recursive: true });
  const state = {
    id: preset.id,
    running: true,
    phase: options.repair === true ? "校验" : "下载",
    percent: options.repair === true ? 100 : 0,
    error: null,
    done: false,
    cancelled: false,
    started: Date.now(),
    finished: null,
    directory: current.directory,
  };
  installStates.set(preset.id, state);
  installPresetId = preset.id;
  let log = "";
  const child = spawn(install.python, [DOWNLOAD_SCRIPT, current.repo, current.directory], {
    cwd: install.genaiDir,
    env: processEnvironment(install),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  installProcess = child;
  const collect = (chunk) => {
    const text = chunk.toString("utf8");
    log = appendLog(log, text);
    const matches = [...text.matchAll(/(\d+)%\|/g)];
    if (matches.length > 0) {
      state.percent = Number(matches[matches.length - 1][1]);
    }
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const finish = (error) => {
    if (installProcess === child) {
      installProcess = null;
      installPresetId = null;
    }
    if (state.cancelled || !state.running) {
      return;
    }
    const latest = modelCacheStatus(preset);
    state.running = false;
    state.finished = Date.now();
    state.bytes = latest.bytes;
    state.files = latest.files;
    state.downloadedFiles = latest.downloadedFiles;
    state.done = latest.installed;
    state.phase = latest.installed ? "完成" : "失败";
    state.percent = latest.installed ? 100 : state.percent;
    if (!latest.installed) {
      state.error = error ?? `模型下载未完成${log === "" ? "" : `：${lastLines(log)}`}`;
    }
  };
  child.on("error", (error) => finish(`下载进程启动失败：${error.message}`));
  child.on("exit", (code) => {
    finish(code === 0 ? null : `下载进程退出码 ${code}${log === "" ? "" : `：${lastLines(log)}`}`);
  });
  return { ...current, install: { ...state } };
}

export async function deleteModelCache(preset) {
  if (activeProcess !== null) {
    throw new Error("Ryzen AI 正在生成，结束作业后再删除模型");
  }
  const state = installStates.get(preset.id);
  if (state !== undefined && state.running) {
    throw new Error("模型正在下载，先取消下载");
  }
  await rm(path.join(modelsRoot(), preset.config.modelId.replace("/", "_")), {
    recursive: true,
    force: true,
  });
  installStates.delete(preset.id);
  return modelCacheStatus(preset);
}

async function writeReferences(references, directory) {
  const files = [];
  for (const [index, data] of references.entries()) {
    const file = path.join(directory, `reference-${index}.png`);
    await writeFile(file, Buffer.from(data, "base64"));
    files.push(file);
  }
  return files;
}

// 命令行参数直接对应 GenAI-SD 的 test/run.py。
function commandArguments(preset, options, directory, references) {
  const config = preset.config;
  const args = [
    "--model_id",
    config.modelId,
    `--prompt=${options.prompt}`,
    `--n_prompt=${options.negativePrompt ?? ""}`,
    "--num_inference_steps",
    String(options.steps),
    "--guidance_scale",
    String(options.cfgScale),
    "--seed",
    String(options.seed),
    "--num_images_per_prompt",
    String(options.batchSize ?? 1),
    "--output_path",
    directory,
    "-W",
    String(options.width),
    "-H",
    String(options.height),
  ];
  if (config.dynamic === true) {
    args.push("-ds");
  }
  if (config.controlnetNone === true) {
    args.push("-C", "None");
  }
  if (config.optimize === true) {
    args.push("-O1");
  }
  if (config.edit === true && references.length > 0) {
    args.push("--edit_image_path", ...references);
  }
  if (config.imageToImage === true && references.length > 0) {
    args.push("--control_image_path", references[0], "--strength", String(options.strength ?? 0.65));
  }
  return args;
}

function appendLog(current, chunk) {
  return `${current}${chunk}`.slice(-LOG_LIMIT);
}

function lastLines(text, count = 8) {
  return text.trim().split(/\r?\n/).filter((line) => line.trim() !== "").slice(-count).join("\n");
}

function parseProgress(text) {
  const clean = text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r/g, "\n");
  let last = null;
  for (const match of clean.matchAll(/(\d+)\s*\/\s*(\d+)\s*\[/g)) {
    const completed = Number(match[1]);
    const total = Number(match[2]);
    if (Number.isFinite(completed) && Number.isFinite(total) && total > 0 && completed <= total) {
      last = { completed, total };
    }
  }
  return last;
}

async function outputImages(directory, log) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    throw new Error("Ryzen AI 没有创建输出目录");
  }
  const files = entries
    .filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(directory, entry.name))
    .sort();
  if (files.length === 0) {
    throw new Error(`Ryzen AI 没有生成图片${log === "" ? "" : `：${lastLines(log)}`}`);
  }
  return Promise.all(files.map(async (file) => (await readFile(file)).toString("base64")));
}

export async function generate(preset, options, context) {
  if (activeProcess !== null) {
    throw new Error("Ryzen AI 已有生成进程在运行");
  }
  if (installProcess !== null) {
    throw new Error("Ryzen AI 模型正在下载，完成后再生成");
  }
  const install = environment();
  // NPU 内存由 GenAI-SD 与 VigenFlow 共用；先结束 VigenFlow 的常驻服务。
  vigenflow.stop();

  mkdirSync(TMP_ROOT, { recursive: true });
  const directory = await mkdtemp(path.join(TMP_ROOT, "job-"));
  const outputDir = path.join(directory, "output");
  const inputDir = path.join(directory, "input");
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(inputDir, { recursive: true });
  try {
    const references = await writeReferences(options.references ?? [], inputDir);
    const args = [install.runEntry, ...commandArguments(preset, options, outputDir, references)];
    context.progress({
      stage: "loading",
      completed: 0,
      total: 0,
      detail: "启动 Ryzen AI，首次使用会下载官方量化模型",
    });

    let log = "";
    const child = spawn(install.python, args, {
      cwd: install.genaiDir,
      env: processEnvironment(install),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeProcess = child;
    activePresetId = preset.id;
    context.external("ryzenai", stop);

    const collect = (chunk) => {
      const text = chunk.toString("utf8");
      log = appendLog(log, text);
      if (text.includes("Image saved")) {
        context.progress({ stage: "saving", completed: options.steps, total: options.steps, detail: "写入生成结果" });
        return;
      }
      const metric = parseProgress(log.slice(-4000));
      if (metric !== null) {
        context.progress({
          stage: "sampling",
          completed: metric.completed,
          total: metric.total,
          detail: "采样中",
        });
      }
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    const exit = await new Promise((resolve) => {
      child.on("error", (error) => resolve({ code: -1, error }));
      child.on("exit", (code) => resolve({ code, error: null }));
    });
    activeProcess = null;
    activePresetId = null;

    if (context.cancelled) {
      throw new Error("作业已取消");
    }
    if (exit.error !== null) {
      throw new Error(`Ryzen AI 启动失败：${exit.error.message}`);
    }
    if (exit.code !== 0) {
      throw new Error(`Ryzen AI 生成失败（退出码 ${exit.code}）${log === "" ? "" : `：${lastLines(log)}`}`);
    }
    context.progress({ stage: "saving", completed: options.steps, detail: "读取生成结果" });
    const images = await outputImages(outputDir, log);
    return { images, videos: [] };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
