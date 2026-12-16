// 基础模型安装：已知来源优先复用其他模型根目录或本地缓存，其余按仓库或地址下载。
//
// 目标根目录由调用方指定：工作台模型供 TheNoise 与 stable-diffusion.cpp 使用，
// ComfyUI 模型写入 ComfyUI 自己的 models 目录。同一来源已经存在于另一个根目录时
// 直接建立硬链接或复制，避免重复下载几 GB 权重。

import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { link, mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { enqueue } from "../downloads/manager.mjs";
import { downloadFromMirrors } from "../downloads/transfer.mjs";
import { expandHome } from "../core/platform.mjs";
import { validatorFor } from "../core/safetensors.mjs";
import { findModelInRoot, modelRoots, rootById, safeModelPath } from "./roots.mjs";
import { findCachedSource, repositoryUrls, sourceById, sourceUrl, sourceUrls } from "./sources.mjs";

function providerLabel(source) {
  return source.provider === "huggingface" ? "Hugging Face" : "ModelScope";
}

async function copyWithProgress(source, target, size, ctx) {
  let received = 0;
  try {
    await pipeline(
      createReadStream(source),
      new Transform({
        transform(chunk, encoding, callback) {
          if (ctx.cancelled) {
            callback(new Error("模型导入已取消"));
            return;
          }
          received += chunk.length;
          ctx.report({ received, total: size });
          callback(null, chunk);
        },
      }),
      createWriteStream(target),
    );
  } catch (error) {
    await rm(target, { force: true }).catch(() => {});
    throw error;
  }
}

async function linkOrCopy(source, target, ctx) {
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${target}`);
  }
  await mkdir(path.dirname(target), { recursive: true });
  const info = await stat(source);
  ctx.report({ phase: "链接模型文件", detail: source, received: 0, total: info.size });
  try {
    await link(source, target);
  } catch {
    ctx.report({ phase: "复制模型文件", detail: source, received: 0, total: info.size });
    await copyWithProgress(source, target, info.size, ctx);
  }
  ctx.report({ phase: "校验模型", received: info.size, total: info.size });
}

async function installFromPath(file, target, ctx, label) {
  ctx.update({ source: label });
  ctx.setPausable(false);
  let created = false;
  try {
    await linkOrCopy(file, target, ctx);
    created = true;
    if (ctx.cancelled) {
      throw new Error("模型安装已取消");
    }
    const validate = validatorFor(target);
    if (validate !== null) {
      validate(target);
    }
    await rm(`${target}.part`, { force: true });
    ctx.report({ phase: "完成", detail: "" });
    return true;
  } catch (error) {
    if (created) {
      await rm(target, { force: true }).catch(() => {});
    } else if (existsSync(target)) {
      throw new Error(`模型文件已存在：${target}`);
    }
    ctx.report({ phase: "已有文件不可用，改用下载", detail: error.message });
    return false;
  }
}

function existingCopy(source, root) {
  for (const other of modelRoots()) {
    if (other.id === root.id || !other.available) {
      continue;
    }
    const file = path.join(other.directory, source.path);
    try {
      const info = statSync(file);
      if (info.isFile() && info.size === source.bytes) {
        return { file, root: other };
      }
    } catch {
      // 继续查找其他根目录。
    }
  }
  return null;
}

async function runKnown(ctx, source, root) {
  const { target, relative } = safeModelPath(root, source.path);
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }

  const copy = existingCopy(source, root);
  if (copy !== null && (await installFromPath(copy.file, target, ctx, `${copy.root.label}已有文件`))) {
    return { root: root.id, path: relative, source: `${copy.root.label}已有文件` };
  }

  const cached = findCachedSource(source);
  if (cached !== null && (await installFromPath(cached, target, ctx, "本地缓存"))) {
    return { root: root.id, path: relative, source: "本地缓存" };
  }

  ctx.setPausable(true);
  ctx.report({ phase: "下载模型", detail: "" });
  await downloadModel(ctx, {
    urls: sourceUrls(source),
    target,
    expectedSha256: source.sha256,
    expectedBytes: source.bytes,
  });
  return { root: root.id, path: relative, source: providerLabel(source) };
}

async function downloadModel(ctx, options) {
  const result = await downloadFromMirrors(ctx, {
    urls: options.urls ?? (options.url === undefined ? [] : [options.url]),
    target: options.target,
    expectedSha256: options.expectedSha256,
    expectedBytes: options.expectedBytes,
    reuseExisting: true,
    validate: validatorFor(options.target),
  });
  ctx.report({ phase: "完成", received: result.bytes, total: result.bytes });
  return result;
}

function cleanUrl(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("缺少模型下载地址");
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("模型下载地址不合法");
  }
  if (url.protocol !== "https:") {
    throw new Error("模型下载地址必须使用 HTTPS");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("模型下载地址不能包含用户名或密码");
  }
  return url.toString();
}

function cleanSha256(value) {
  if (value === undefined || value === null || value === "") {
    return "";
  }
  const text = String(value).trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(text)) {
    throw new Error("SHA-256 必须是 64 位十六进制字符串");
  }
  return text;
}

function cleanBytes(value) {
  if (value === undefined || value === null || value === "") {
    return 0;
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error("文件字节数必须是正整数");
  }
  return number;
}

function cleanProvider(value) {
  if (value === "modelscope" || value === "huggingface") {
    return value;
  }
  throw new Error("请选择 ModelScope 或 Hugging Face 仓库");
}

function ensureNotShadowed(root, relative) {
  const found = findModelInRoot(root, relative);
  if (found !== null) {
    throw new Error(`模型已可通过${found.label}使用：${found.file}`);
  }
}

function taskFor(root, relative, target, label, source, meta, runner, network = true, retry = null) {
  return enqueue({
    kind: "model",
    subject: `model:${root.id}:${relative}`,
    label,
    source,
    target,
    meta: { root: root.id, path: relative, ...meta },
    replaceFinishedSubject: true,
    network,
    retry,
    runner,
  });
}

export function installKnownModel(id, rootId = "workbench") {
  const source = sourceById(typeof id === "string" ? id : "");
  if (source === null) {
    throw new Error("未知的模型来源");
  }
  const root = rootById(rootId);
  const { target, relative } = safeModelPath(root, source.path);
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  ensureNotShadowed(root, relative);
  return taskFor(
    root,
    relative,
    target,
    `${source.label} · ${root.label}`,
    providerLabel(source),
    { sourceId: source.id },
    (ctx) => runKnown(ctx, source, root),
    true,
    {
      kind: "download",
      url: sourceUrl(source),
      urls: sourceUrls(source),
      sha256: source.sha256,
      bytes: source.bytes,
      result: { root: root.id, path: relative, source: providerLabel(source) },
    },
  );
}

export function installCustomModel(body) {
  const root = rootById(typeof body.root === "string" ? body.root : "workbench");
  const pathValue = typeof body.path === "string" ? body.path : "";
  const { target, relative } = safeModelPath(root, pathValue);
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  ensureNotShadowed(root, relative);
  const url = cleanUrl(body.url);
  const sha256 = cleanSha256(body.sha256);
  const bytes = cleanBytes(body.bytes);
  return taskFor(
    root,
    relative,
    target,
    `${root.label} · 自定义模型 · ${path.basename(relative)}`,
    "自定义地址",
    { url },
    async (ctx) => {
      ctx.setPausable(true);
      ctx.report({ phase: "下载模型" });
      await downloadModel(ctx, {
        url,
        target,
        expectedSha256: sha256 === "" ? null : sha256,
        expectedBytes: bytes,
      });
      return { root: root.id, path: relative, source: "自定义地址" };
    },
    true,
    {
      kind: "download",
      url,
      sha256,
      bytes,
      result: { root: root.id, path: relative, source: "自定义地址" },
    },
  );
}

// 通用多地址模型安装：ComfyUI Manager 目录里的条目直接给出文件地址，
// 同一文件可以有多个镜像；这里与仓库安装共用下载、暂停、重试与校验流程。
export function installUrlModel(body) {
  const root = rootById(typeof body.root === "string" && body.root !== "" ? body.root : "workbench");
  const { target, relative } = safeModelPath(root, body.path, { allowLora: body.allowLora === true });
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  ensureNotShadowed(root, relative);
  const rawUrls = Array.isArray(body.urls) ? body.urls : (body.url === undefined ? [] : [body.url]);
  if (rawUrls.length === 0) {
    throw new Error("缺少模型下载地址");
  }
  const urls = [...new Set(rawUrls.map(cleanUrl))];
  const bytes = cleanBytes(body.bytes);
  const label = typeof body.label === "string" && body.label.trim() !== ""
    ? body.label.trim().slice(0, 200)
    : `${root.label} · ${path.basename(relative)}`;
  const source = typeof body.source === "string" && body.source.trim() !== ""
    ? body.source.trim().slice(0, 80)
    : "模型地址";
  const meta = body.meta !== null && typeof body.meta === "object" && !Array.isArray(body.meta)
    ? body.meta
    : {};
  return taskFor(
    root,
    relative,
    target,
    label,
    source,
    meta,
    async (ctx) => {
      ctx.setPausable(true);
      ctx.report({ phase: "下载模型", detail: source });
      await downloadModel(ctx, {
        urls,
        target,
        expectedSha256: null,
        expectedBytes: bytes,
      });
      return { root: root.id, path: relative, source };
    },
    true,
    {
      kind: "download",
      url: urls[0],
      urls,
      sha256: "",
      bytes,
      result: { root: root.id, path: relative, source },
    },
  );
}

export function installRepositoryModel(body) {
  const root = rootById(typeof body.root === "string" ? body.root : "workbench");
  const provider = cleanProvider(body.provider);
  const repo = String(body.repo ?? "").trim();
  const file = String(body.repoFile ?? "").trim();
  const revision = String(body.revision ?? "").trim();
  const pathValue = typeof body.path === "string" ? body.path : "";
  const { target, relative } = safeModelPath(root, pathValue);
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  ensureNotShadowed(root, relative);
  const urls = repositoryUrls(provider, repo, revision, file);
  const url = urls[0];
  const label = provider === "modelscope" ? "ModelScope" : "Hugging Face";
  return taskFor(
    root,
    relative,
    target,
    `${root.label} · ${path.basename(relative)}`,
    label,
    { repo, repoFile: file, revision, url },
    async (ctx) => {
      ctx.setPausable(true);
      ctx.report({ phase: "下载模型", detail: repo });
      await downloadModel(ctx, { urls, target, expectedSha256: null, expectedBytes: 0 });
      return { root: root.id, path: relative, source: label };
    },
    true,
    {
      kind: "download",
      url,
      urls,
      sha256: "",
      bytes: 0,
      result: { root: root.id, path: relative, source: label },
    },
  );
}

// 从本机文件导入模型：同一磁盘优先建立硬链接，跨磁盘流式复制并报告进度。
// 导入走下载管理器的进程队列，取消时不会留下目标文件或半成品。
export function importModelFromPath(body) {
  const root = rootById(typeof body.root === "string" ? body.root : "workbench");
  const rawSource = typeof body.source === "string" ? body.source.trim() : "";
  const source = expandHome(rawSource);
  if (source === "" || !path.isAbsolute(source)) {
    throw new Error("本机路径必须是绝对路径（支持 ~ 家目录写法）");
  }
  const resolved = path.resolve(source);
  let info;
  try {
    info = statSync(resolved);
  } catch {
    throw new Error(`找不到本机文件：${resolved}`);
  }
  if (!info.isFile()) {
    throw new Error(`本机路径不是文件：${resolved}`);
  }
  const { target, relative } = safeModelPath(root, String(body.path ?? ""));
  if (path.resolve(target) === resolved) {
    throw new Error("本机文件已经在目标位置");
  }
  if (existsSync(target)) {
    throw new Error(`模型文件已存在：${relative}`);
  }
  ensureNotShadowed(root, relative);
  return taskFor(
    root,
    relative,
    target,
    `${root.label} · 导入 · ${path.basename(relative)}`,
    "本机导入",
    { importSource: resolved },
    async (ctx) => {
      ctx.update({ source: "本机导入", detail: resolved });
      ctx.setPausable(false);
      ctx.setCancellable(true);
      let created = false;
      try {
        await linkOrCopy(resolved, target, ctx);
        created = true;
        if (ctx.cancelled) {
          throw new Error("模型导入已取消");
        }
        const validate = validatorFor(target);
        if (validate !== null) {
          validate(target);
        }
        ctx.report({ phase: "完成", received: info.size, total: info.size });
        return { root: root.id, path: relative, source: "本机导入" };
      } catch (error) {
        if (created || existsSync(target)) {
          await rm(target, { force: true }).catch(() => {});
        }
        throw error;
      }
    },
    false,
  );
}
