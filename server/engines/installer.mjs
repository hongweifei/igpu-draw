// 引擎安装：进入统一下载管理器，依次下载、校验、解压、就位。
//
// 下载部分由 downloads 模块处理：并发队列、Range 续传、暂停/继续、取消与
// SHA-256 校验都在那里完成。这里只负责挑选下载源、解压和安装目录替换。
// 安装任务与 LoRA、权重准备一起显示在统一下载管理器中。

import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { restoreVigenflowLoras } from "../backends/vigenflow-loras.mjs";
import { downloadFile, enqueue, taskBySubject } from "../downloads/index.mjs";
import { killTree } from "./processes.mjs";
import { ENGINE_MANIFEST, engineHome, enginesDir, findEngine } from "./registry.mjs";

const DOWNLOAD_DIR = path.join(enginesDir(), ".downloads");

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

function extract(archive, target, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("解压已中止"));
      return;
    }
    const tar = process.platform === "win32" ? "tar.exe" : "tar";
    const child = spawn(tar, ["-xf", archive, "-C", target], { windowsHide: true });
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
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (aborted) {
        reject(new Error("解压已中止"));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`解压失败（退出码 ${code}）：${stderr.slice(0, 300)}`));
    });
  });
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
  return path.join(target, process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "python.exe" : "python");
}

async function installPythonEngine(engine, install) {
  const target = engineHome(engine.id);
  const bootstrap = process.env.OPENVINO_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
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
  const archive = path.join(DOWNLOAD_DIR, `${id}.zip`);
  const staging = path.join(DOWNLOAD_DIR, `${id}-staging`);
  const partFiles = parts.length > 1
    ? parts.map((part, index) => path.join(DOWNLOAD_DIR, `${id}.zip.part${String(index + 1).padStart(2, "0")}`))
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
      await extract(archive, staging, ctx.signal);
      ctx.setPausable(false);
      if (ctx.signal.aborted) {
        throw new Error("安装已中止");
      }
      const root = await resolveInstallRoot(staging, engine.marker);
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
