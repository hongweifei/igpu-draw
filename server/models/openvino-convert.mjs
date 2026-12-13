// OpenVINO GenAI 模型转换：把 Hugging Face Diffusers 模型转换为 OpenVINO IR。
//
// 转换使用引擎自带的 genai-cli export，过程作为统一下载管理器任务运行。
// 输出先写入隐藏临时目录，校验成功后原子移动到 OpenVINO 模型根目录。

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { enqueue } from "../downloads/index.mjs";
import { engineHome, findEngine } from "../engines/registry.mjs";
import { huggingFaceEndpoints } from "./sources.mjs";
import { killTree } from "../engines/processes.mjs";
import { isOpenvinoModelDirectory, openvinoModelRoot } from "./openvino/paths.mjs";
import { invalidateOpenvinoCache } from "./presets/openvino.mjs";

function genaiCli() {
  const directory = engineHome("openvino");
  const candidates = process.platform === "win32"
    ? [path.join(directory, "Scripts", "genai-cli.exe")]
    : [path.join(directory, "bin", "genai-cli"), path.join(directory, "Scripts", "genai-cli")];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error("没有找到 genai-cli，请重新安装 OpenVINO GenAI 引擎");
  }
  return found;
}

function conversionArgs(model, output) {
  const args = [
    "export",
    "-m",
    model.repo,
    "--task",
    model.task ?? "stable-diffusion",
    "--weight-format",
    model.weightFormat ?? "int8",
    "--library",
    "diffusers",
  ];
  if (model.trustRemoteCode === true) {
    args.push("--trust-remote-code");
  }
  args.push(output);
  return args;
}

const PYTHON = () => path.join(engineHome("openvino"), findEngine("openvino")?.marker ?? "python");
const EXPORT_MODULES = ["torch", "torchvision", "transformers", "huggingface_hub", "nncf", "packaging", "uv", "diffusers"];

function exportDependenciesReady(python) {
  const script = `import importlib.util,sys; sys.exit(0 if all(importlib.util.find_spec(name) is not None for name in ${JSON.stringify(EXPORT_MODULES)}) else 1)`;
  return spawnSync(python, ["-c", script], { windowsHide: true, stdio: "ignore" }).status === 0;
}

function streamProcess(ctx, command, args, cwd, phase = "转换模型", onLine = null, env = undefined) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: env ?? process.env,
    });
    let stderr = "";
    let buffer = "";
    const report = (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/[\r\n]+/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const detail = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
        if (detail === "") {
          continue;
        }
        if (onLine !== null) {
          onLine(detail);
        } else {
          ctx.report({ phase, detail: detail.slice(0, 200) });
        }
      }
    };
    const onAbort = () => {
      if (child.pid !== undefined) {
        killTree(child.pid);
      } else {
        child.kill();
      }
    };
    ctx.signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", report);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      report(chunk);
    });
    child.on("error", (error) => {
      ctx.signal.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      ctx.signal.removeEventListener("abort", onAbort);
      if (ctx.cancelled) {
        reject(new Error("模型转换已取消"));
        return;
      }
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`模型转换命令失败（退出码 ${code}）：${stderr.trim().slice(-600)}`));
    });
  });
}

async function ensureExportDependencies(ctx) {
  const python = PYTHON();
  if (exportDependenciesReady(python)) {
    return;
  }
  ctx.report({ phase: "安装转换依赖", detail: "首次转换会安装 PyTorch、Diffusers 与 OpenVINO 导出工具" });
  await streamProcess(
    ctx,
    python,
    [
      "-m",
      "pip",
      "install",
      "--disable-pip-version-check",
      "--progress-bar",
      "off",
      "openvino-genai[export]",
      "diffusers",
    ],
    path.dirname(python),
    "安装转换依赖",
    () => {},
  );
  if (!exportDependenciesReady(python)) {
    throw new Error("OpenVINO 转换依赖安装后仍不完整，请重新安装 OpenVINO GenAI 引擎");
  }
}

function conversionProgress(ctx, line) {
  const percent = /(\d{1,3})%/.exec(line);
  const counts = /\b(\d+)\/(\d+)\b/.exec(line);
  if (percent !== null && counts !== null) {
    const value = Number(counts[1]);
    const max = Number(counts[2]);
    const source = /Fetching/i.test(line);
    ctx.report({
      phase: source ? "下载源模型" : "转换模型",
      detail: source ? `已获取 ${value} / ${max} 个文件` : `转换进度 ${value} / ${max}`,
      meta: {
        conversionProgress: {
          value,
          max,
          percent: Number(percent[1]),
        },
      },
    });
    return;
  }
  if (line.includes("|") && line.includes("%")) {
    return;
  }
  ctx.report({
    phase: "转换模型",
    detail: line.slice(0, 200),
    meta: { conversionProgress: null },
  });
}

function runConversion(ctx, model, output) {
  return streamProcess(
    ctx,
    genaiCli(),
    conversionArgs(model, output),
    engineHome("openvino"),
    "转换模型",
    (line) => conversionProgress(ctx, line),
    {
      ...process.env,
      HF_ENDPOINT: process.env.HF_ENDPOINT ?? huggingFaceEndpoints()[0],
    },
  );
}

function normalizeModel(input) {
  const repo = typeof input.repo === "string" ? input.repo.trim() : "";
  const directory = typeof input.directory === "string" ? input.directory.trim() : "";
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error("模型仓库需要写成 owner/name");
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(directory)) {
    throw new Error("模型目录名只能包含字母、数字、点、下划线与连字符");
  }
  const weightFormat = typeof input.weightFormat === "string" && input.weightFormat !== ""
    ? input.weightFormat
    : "int8";
  if (!["fp32", "fp16", "int8", "int4", "nf4"].includes(weightFormat)) {
    throw new Error("不支持的权重格式");
  }
  return {
    repo,
    directory,
    weightFormat,
    task: typeof input.task === "string" && input.task !== "" ? input.task : "stable-diffusion",
    trustRemoteCode: input.trustRemoteCode === true,
    label: typeof input.label === "string" && input.label !== "" ? input.label : directory,
  };
}

export function enqueueOpenvinoConversion(input) {
  const model = normalizeModel(input);
  const root = openvinoModelRoot();
  const target = path.join(root, model.directory);
  if (isOpenvinoModelDirectory(target)) {
    throw new Error(`OpenVINO 模型已安装：${model.directory}`);
  }
  return enqueue({
    kind: "model",
    subject: `openvino:${model.directory}`,
    label: `OpenVINO 转换 · ${model.label}`,
    source: `https://huggingface.co/${model.repo}`,
    target,
    total: 0,
    phase: "排队中",
    replaceFinishedSubject: true,
    pausable: false,
    cancellable: true,
    retryable: true,
    meta: { directory: model.directory, repo: model.repo },
    runner: async (ctx) => {
      await mkdir(root, { recursive: true });
      const partial = path.join(root, `.${model.directory}.converting`);
      await rm(partial, { recursive: true, force: true });
      await mkdir(partial, { recursive: true });
      ctx.report({ phase: "转换模型", detail: `准备转换 ${model.repo}` });
      try {
        await ensureExportDependencies(ctx);
        await runConversion(ctx, model, partial);
        if (!isOpenvinoModelDirectory(partial)) {
          throw new Error("转换结果不是有效的 OpenVINO IR 模型目录");
        }
        await rm(target, { recursive: true, force: true });
        await rename(partial, target);
        invalidateOpenvinoCache();
        ctx.report({ phase: "完成", detail: model.directory });
        return { root: "openvino", path: model.directory, repo: model.repo };
      } catch (error) {
        await rm(partial, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    },
  });
}
