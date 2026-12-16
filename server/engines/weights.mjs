// VigenFlow 权重准备：作为进程任务进入统一下载管理器。
//
// 权重由 prepare_base.exe 从 Hugging Face 拉取，工具按分片报告下载量；
// 这里把工具的每个输出行转换成管理器进度。取消时结束整棵进程树。
// 权重准备不能暂停，管理器界面只提供取消与重试。

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { runtimeSettings } from "../core/runtime-settings.mjs";
import { enqueue, taskBySubject } from "../downloads/manager.mjs";
import { allPresets } from "../models/catalog.mjs";
import { stop as stopVigenflow, weightsDirectory, weightsRoot } from "../backends/vigenflow.mjs";
import { killTree } from "./processes.mjs";
import { engineHome } from "./registry.mjs";

const GIB = 1024 ** 3;
const DOWNLOAD_PATTERN = /download\s+(\S+)\s+([\d.]+)\/([\d.]+)\s*GiB/;

export function weightModels() {
  const entries = [];
  for (const preset of allPresets()) {
    if (preset.nodeId !== "local" || preset.channel !== "npu") {
      continue;
    }
    for (const model of [preset.config.model, preset.config.editModel]) {
      if (model === undefined) {
        continue;
      }
      let directory;
      try {
        directory = weightsDirectory(model);
      } catch {
        continue;
      }
      const existing = entries.find((item) => item.directory === directory);
      if (existing !== undefined) {
        if (!existing.models.includes(model)) {
          existing.models.push(model);
        }
        continue;
      }
      entries.push({
        directory,
        models: [model],
        model,
        ready: weightsReady(directory),
      });
    }
  }
  return entries;
}

function weightsReady(directory) {
  const root = weightsRoot();
  if (root === null) {
    return false;
  }
  return existsSync(path.join(root, directory, "prepare_manifest.json"));
}

function idleState(directory) {
  return {
    id: directory,
    directory,
    running: false,
    status: "idle",
    phase: "idle",
    detail: "",
    file: null,
    received: 0,
    total: 0,
    error: null,
    done: false,
  };
}

function prepareView(directory) {
  const task = taskBySubject(`prepare:${directory}`);
  if (task === null) {
    return idleState(directory);
  }
  return {
    id: directory,
    taskId: task.id,
    directory,
    running: task.status === "queued" || task.status === "running" || task.status === "paused",
    status: task.status,
    phase: task.phase,
    detail: task.detail,
    file: task.meta?.file ?? null,
    received: task.received,
    total: task.total,
    error: task.status === "failed" ? task.error : null,
    done: task.status === "completed",
  };
}

export function prepareStates() {
  return Object.fromEntries(weightModels().map((item) => [item.directory, prepareView(item.directory)]));
}

function applyLine(ctx, line) {
  ctx.report({ detail: line });
  const download = DOWNLOAD_PATTERN.exec(line);
  if (download !== null) {
    ctx.report({
      phase: "下载权重",
      meta: { file: download[1] },
      received: Math.round(Number(download[2]) * GIB),
      total: Math.round(Number(download[3]) * GIB),
    });
    return;
  }
  if (line.includes("resolving")) {
    ctx.report({ phase: "解析仓库" });
    return;
  }
  if (line.includes("unpack") || line.includes("extract") || line.includes("packing")) {
    ctx.report({ phase: "解包权重" });
  }
}

function runPrepare(ctx, { directory, executable, force }) {
  return new Promise((resolve, reject) => {
    const root = weightsRoot();
    if (root === null) {
      reject(new Error("VigenFlow 没有找到权重根目录，先安装 VigenFlow 程序包"));
      return;
    }
    ctx.report({ phase: "解析仓库", detail: "" });
    if (ctx.signal.aborted) {
      reject(new Error("权重准备已中止"));
      return;
    }
    const args = ["--weights_root", root, "--only", directory];
    if (force) {
      args.push("--force");
    }
    const network = runtimeSettings().network;
    const hfEndpoint = network.hfEndpoint || network.hfMirror || "https://huggingface.co";
    const child = spawn(executable, args, {
      cwd: path.dirname(executable),
      windowsHide: true,
      env: { ...process.env, HF_ENDPOINT: hfEndpoint },
    });
    const lines = [];
    let settled = false;
    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      ctx.signal.removeEventListener("abort", onAbort);
      if (error !== undefined) {
        reject(error);
        return;
      }
      resolve({ directory });
    };
    const onAbort = () => {
      if (child.pid !== undefined) {
        killTree(child.pid);
      } else {
        child.kill();
      }
      finish(new Error("权重准备已中止"));
    };
    ctx.signal.addEventListener("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim() === "") {
          continue;
        }
        lines.push(line);
        applyLine(ctx, line);
      }
    });

    let errorText = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      errorText += chunk;
    });

    child.on("error", (error) => {
      finish(error);
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }
      if (code !== 0) {
        const failure = lines.find((line) => line.includes("FAILED"));
        const stderr = errorText.trim();
        finish(new Error(failure ?? (stderr === "" ? `准备工具退出码 ${code}` : stderr.slice(0, 300))));
        return;
      }
      if (!weightsReady(directory)) {
        finish(new Error(`准备工具执行完毕，但 ${directory} 里没有权重清单`));
        return;
      }
      ctx.report({ phase: "完成", detail: "" });
      finish();
    });
  });
}

// 权重准备任务的可重建执行器；服务重启后下载管理器用它恢复任务。
export function prepareRunner(model, force = false) {
  return async (ctx) => {
    const directory = weightsDirectory(model);
    const executable = path.join(engineHome("vigenflow"), "prepare", "prepare_base.exe");
    if (!existsSync(executable)) {
      throw new Error("VigenFlow 发行包里缺少 prepare/prepare_base.exe");
    }
    if (weightsRoot() === null) {
      throw new Error("VigenFlow 没有找到权重根目录，先安装 VigenFlow 程序包");
    }
    stopVigenflow();
    return runPrepare(ctx, { directory, executable, force });
  };
}

export function prepareWeights(model, force = false) {
  const directory = weightsDirectory(model);
  const executable = path.join(engineHome("vigenflow"), "prepare", "prepare_base.exe");
  if (!existsSync(executable)) {
    throw new Error("VigenFlow 发行包里缺少 prepare/prepare_base.exe");
  }
  const root = weightsRoot();
  if (root === null) {
    throw new Error("VigenFlow 没有找到权重根目录，先安装 VigenFlow 程序包");
  }
  const existing = taskBySubject(`prepare:${directory}`);
  if (existing !== null && ["queued", "running", "paused"].includes(existing.status)) {
    throw new Error(`${directory} 的权重正在准备`);
  }
  stopVigenflow();
  return enqueue({
    kind: "prepare",
    subject: `prepare:${directory}`,
    label: `VigenFlow 权重 · ${directory}`,
    source: "Hugging Face",
    target: path.join(root, directory),
    meta: { directory, model, force },
    replaceFinishedSubject: true,
    network: false,
    pausable: false,
    retryable: true,
    runner: prepareRunner(model, force),
  });
}