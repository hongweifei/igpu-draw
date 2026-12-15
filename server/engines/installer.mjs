// 引擎安装：进入统一下载管理器，依次下载、校验、解压、就位。
//
// 下载部分由 downloads 模块处理：并发队列、Range 续传、暂停/继续、取消与
// SHA-256 校验都在那里完成。这里只负责挑选下载源、解压和安装目录替换。
// 安装任务与 LoRA、权重准备一起显示在统一下载管理器中。

import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { restoreVigenflowLoras } from "../backends/vigenflow-loras.mjs";
import { downloadFile, enqueue, taskBySubject } from "../downloads/index.mjs";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { killTree } from "./processes.mjs";
import { archiveKind, IS_WINDOWS, platformLabel, venvLayout } from "./platform.mjs";
import { ENGINE_MANIFEST, engineHome, engineSupported, enginesDir, findEngine } from "./registry.mjs";

function downloadsDir() {
  return path.join(enginesDir(), ".downloads");
}

function idleState(id) {
  return {
    id,
    running: false,
    status: "idle",
    phase: "idle",
    received: 0,
    total: 0,
    error: null,
    done: false,
  };
}

// 下载源测速：并发取一小段，比出当前最快的地址。
async function pickSource(url, mirrors, signal) {
  const candidates = [url, ...mirrors.map((prefix) => prefix + url)];
  const measured = await Promise.all(candidates.map(async (candidate) => {
    const started = Date.now();
    try {
      const response = await fetch(candidate, {
        headers: { Range: "bytes=0-262143" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      });
      const bytes = (await response.arrayBuffer()).byteLength;
      const seconds = Math.max((Date.now() - started) / 1000, 0.001);
      return { url: candidate, speed: bytes / 1024 / seconds };
    } catch {
      return { url: candidate, speed: 0 };
    }
  }));
  measured.sort((left, right) => right.speed - left.speed);
  return measured[0].speed > 0 ? measured[0].url : url;
}

async function resolveInstallRoot(directory, marker) {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.length === 1 && entries[0].isDirectory()) {
    const inner = path.join(directory, entries[0].name);
    const info = await stat(path.join(inner, marker)).catch(() => null);
    if (info !== null && info.isFile()) {
      return inner;
    }
  }
  return directory;
}

// 运行一个外部的解压命令；返回退出码而不把非零退出当成异常，
// 这样 ZIP 可以在 unzip 不可用或失败时继续尝试 Python。
function runTool(command, args, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("解压已中止"));
      return;
    }
    const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      if (child.pid !== undefined) {
        killTree(child.pid);
      } else {
        child.kill();
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-2000);
    });
    child.on("error", (error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (aborted || signal.aborted) {
        reject(new Error("解压已中止"));
        return;
      }
      resolve({ code, stderr: stderr.trim() });
    });
  });
}

// Linux 发行包里的 ZIP 没有可用的 tar 实现：优先 unzip（保留 Unix 权限位），
// 回退到 Python 标准库的 zipfile。两者都不可用时给出可执行的安装提示。
async function extractZip(archive, target, signal) {
  let failure = "";
  const unzip = await runTool("unzip", ["-q", "-o", archive, "-d", target], signal)
    .catch((error) => error);
  if (!(unzip instanceof Error)) {
    if (unzip.code === 0) {
      return;
    }
    failure = unzip.stderr;
  } else if (unzip.code !== "ENOENT") {
    throw unzip;
  }
  for (const python of ["python3", "python"]) {
    const result = await runTool(python, ["-m", "zipfile", "-e", archive, target], signal)
      .catch((error) => error);
    if (!(result instanceof Error)) {
      if (result.code === 0) {
        return;
      }
      failure = result.stderr === "" ? failure : result.stderr;
      continue;
    }
    if (result.code !== "ENOENT") {
      throw result;
    }
  }
  throw new Error(
    failure === ""
      ? "解压 ZIP 失败：系统缺少 unzip 与 python3，请先安装 unzip 或 python3"
      : `解压 ZIP 失败：${failure.slice(0, 300)}`,
  );
}

async function extract(archive, target, signal, kind) {
  // Windows 的 tar.exe 是 bsdtar，能直接展开 ZIP；Linux 交给 unzip/Python。
  if (kind === "zip" && !IS_WINDOWS) {
    return extractZip(archive, target, signal);
  }
  const result = await runTool(
    IS_WINDOWS ? "tar.exe" : "tar",
    [kind === "zip" ? "-xf" : "-xzf", archive, "-C", target],
    signal,
  );
  if (result.code !== 0) {
    throw new Error(`解压失败（退出码 ${result.code}）：${result.stderr.slice(0, 300)}`);
  }
}

// Windows 的 ZIP 本来就没有 Unix 权限位；Linux 用 Python 解压时会丢掉
// 可执行位，这里按发行包声明的入口补上。.sh 一律可执行。
function globPattern(pattern) {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${escaped}$`);
}

async function grantExecutables(root, patterns) {
  if (IS_WINDOWS) {
    return;
  }
  const matchers = (Array.isArray(patterns) ? patterns : []).map(globPattern);
  const walk = async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(file);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (!relative.endsWith(".sh") && !matchers.some((matcher) => matcher.test(relative))) {
        continue;
      }
      const info = await stat(file);
      if ((info.mode & 0o111) === 0) {
        await chmod(file, 0o755);
      }
    }
  };
  await walk(root);
}

function installView(id, task) {
  if (task === null) {
    return idleState(id);
  }
  return {
    id,
    taskId: task.id,
    running: task.status === "queued" || task.status === "running",
    status: task.status,
    phase: task.phase,
    received: task.received,
    total: task.total,
    error: task.status === "failed" ? task.error : null,
    done: task.status === "completed",
  };
}

export function installState(id) {
  return installView(id, taskBySubject(`engine:${id}`));
}

export async function resolveInstall(engine) {
  return typeof engine.install.resolve === "function"
    ? await engine.install.resolve()
    : engine.install;
}

// 安装一个引擎：解析发行版 → 下载 → 校验 → 解压 → 就位 → 复查标记文件。
function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let output = "";
    const emit = (chunk) => {
      output += chunk;
      const lines = output.split(/\r?\n/);
      output = lines.pop() ?? "";
      for (const line of lines) {
        const text = line.trim();
        if (text !== "") {
          options.onOutput?.(text);
        }
      }
    };
    child.stdout.on("data", (chunk) => {
      emit(chunk.toString());
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr = `${stderr}${text}`.slice(-4000);
      emit(text);
    });
    const onAbort = () => {
      if (child.pid !== undefined) {
        killTree(child.pid);
      } else {
        child.kill();
      }
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (error) => {
      options.signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", onAbort);
      if (options.signal?.aborted) {
        reject(new Error("安装已中止"));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} 退出码 ${code}${stderr === "" ? "" : `：${stderr.slice(-1200)}`}`));
    });
  });
}

function openvinoPython(target) {
  return venvLayout(target).python;
}

async function installPythonEngine(engine, install) {
  const target = engineHome(engine.id);
  const configured = runtimeSettings().openvino.python;
  const bootstrap = configured !== "" ? configured : (IS_WINDOWS ? "python" : "python3");
  return enqueue({
    kind: "engine",
    subject: `engine:${engine.id}`,
    label: install.label ?? `${engine.label} 安装`,
    source: "pip",
    target,
    total: 0,
    meta: { engineId: engine.id, kind: "python", python: bootstrap },
    replaceFinishedSubject: true,
    network: true,
    pausable: false,
    runner: async (ctx) => {
      await mkdir(path.dirname(target), { recursive: true });
      ctx.report({ phase: "创建 Python 环境" });
      await runProcess(bootstrap, ["-m", "venv", target], { signal: ctx.signal });
      const python = openvinoPython(target);
      const info = await stat(python).catch(() => null);
      if (info === null || !info.isFile()) {
        throw new Error(`没有创建可用的 Python 环境：${python}`);
      }
      ctx.report({ phase: "安装 Python 依赖", detail: "首次安装需要下载 OpenVINO 运行时" });
      const packages = Array.isArray(install.packages) && install.packages.length > 0
        ? install.packages
        : ["openvino-genai", "pillow"];
      const reportLine = (line) => ctx.report({ detail: line.slice(0, 180) });
      await runProcess(python, ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", "--upgrade", "pip"], { signal: ctx.signal, onOutput: reportLine });
      await runProcess(python, ["-m", "pip", "install", "--disable-pip-version-check", "--progress-bar", "off", ...packages], { signal: ctx.signal, onOutput: reportLine });
      ctx.report({ phase: "完成" });
      return { id: engine.id, directory: target };
    },
  });
}

export async function installEngine(id) {
  const engine = findEngine(id);
  if (engine === null) {
    throw new Error(`未知的引擎：${id}`);
  }
  if (!engineSupported(engine)) {
    throw new Error(`${engine.label} 不支持当前平台：${platformLabel()}`);
  }
  if (engine.install === null) {
    throw new Error(engine.installHint ?? `${engine.label} 没有可自动安装的发行包`);
  }
  const install = await resolveInstall(engine);
  if (install.kind === "python") {
    return installPythonEngine(engine, install);
  }
  if (typeof install.url !== "string" || install.url === "") {
    throw new Error(`${engine.label} 的安装地址为空`);
  }
  const parts = Array.isArray(install.parts) && install.parts.length > 0
    ? install.parts
    : [{ url: install.url, sha256: install.sha256 ?? null, bytes: install.bytes ?? 0 }];
  const target = engineHome(id);
  const downloadDir = downloadsDir();
  const kind = install.archive ?? archiveKind(parts[0].name ?? install.url) ?? "zip";
  const archive = path.join(downloadDir, `${id}.${kind === "tar.gz" ? "tar.gz" : "zip"}`);
  const staging = path.join(downloadDir, `${id}-staging`);
  const partFiles = parts.length > 1
    ? parts.map((part, index) => path.join(downloadDir, `${id}.${kind === "tar.gz" ? "tar.gz" : "zip"}.part${String(index + 1).padStart(2, "0")}`))
    : [];
  const totalBytes = Number(install.bytes) || parts.reduce((sum, part) => sum + (Number(part.bytes) || 0), 0);

  return enqueue({
    kind: "engine",
    subject: `engine:${id}`,
    label: install.label ?? `${engine.label} 安装`,
    source: install.url,
    target,
    total: totalBytes,
    meta: { engineId: id, archive, staging },
    replaceFinishedSubject: true,
    network: true,
    runner: async (ctx) => {
      ctx.setCleanup(async () => {
        await rm(archive, { force: true });
        await Promise.all(partFiles.map((file) => rm(file, { force: true })));
        await rm(staging, { recursive: true, force: true });
      });
      if (parts.length === 1) {
        ctx.report({ phase: "下载" });
        const source = await pickSource(parts[0].url, install.mirrors ?? [], ctx.signal);
        ctx.update({ source });
        await downloadFile(ctx, {
          url: source,
          target: archive,
          expectedSha256: parts[0].sha256 ?? null,
          expectedBytes: Number(parts[0].bytes) || 0,
          reuseExisting: true,
        });
      } else {
        for (const [index, part] of parts.entries()) {
          ctx.report({ phase: `下载分片 ${index + 1}/${parts.length}` });
          const source = await pickSource(part.url, install.mirrors ?? [], ctx.signal);
          ctx.update({ source });
          await downloadFile(ctx, {
            url: source,
            target: partFiles[index],
            expectedSha256: part.sha256 ?? null,
            expectedBytes: Number(part.bytes) || 0,
            reuseExisting: true,
          });
        }
        ctx.report({ phase: "合并分片" });
        await rm(archive, { force: true });
        for (const [index, file] of partFiles.entries()) {
          await pipeline(
            createReadStream(file),
            createWriteStream(archive, { flags: index === 0 ? "w" : "a" }),
          );
        }
        await Promise.all(partFiles.map((file) => rm(file, { force: true })));
      }
      ctx.report({ phase: "解压" });
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      await extract(archive, staging, ctx.signal, kind);
      ctx.setPausable(false);
      if (ctx.signal.aborted) {
        throw new Error("安装已中止");
      }
      const root = await resolveInstallRoot(staging, engine.marker);
      // tar.gz 自带 Unix 权限位；只有 ZIP 的 Python 回退会丢掉可执行位。
      if (kind === "zip") {
        await grantExecutables(root, install.executables);
      }
      const info = await stat(path.join(root, engine.marker)).catch(() => null);
      if (info === null || !info.isFile()) {
        throw new Error(`安装包里没有 ${engine.marker}，发行包可能不对`);
      }
      ctx.report({ phase: "就位" });
      await rm(target, { recursive: true, force: true });
      await mkdir(path.dirname(target), { recursive: true });
      await rename(root, target);
      await writeFile(
        path.join(target, ENGINE_MANIFEST),
        `${JSON.stringify({
          id,
          version: install.version ?? null,
          target: install.target ?? null,
          label: install.label,
          url: install.url,
          installedAt: new Date().toISOString(),
        }, null, 2)}\n`,
        "utf8",
      );
      await rm(staging, { recursive: true, force: true });
      await rm(archive, { force: true });
      if (id === "vigenflow") {
        await restoreVigenflowLoras().catch((error) => {
          console.error(`恢复 VigenFlow LoRA 注册失败：${error.message}`);
        });
      }
      ctx.report({ phase: "完成" });
      return { id, directory: target };
    },
  });
}
