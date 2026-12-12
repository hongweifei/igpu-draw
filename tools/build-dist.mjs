// 构建 Windows 分发目录与压缩包。
//
// 默认生成带 Node.js 运行时的便携版；--slim 生成依赖系统 Node.js 的精简版。
// 构建只包含代码与静态资源，不包含模型、引擎、结果、配置或下载缓存。

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PACKAGE = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const ARGS = process.argv.slice(2);

function option(name, fallback = null) {
  const index = ARGS.indexOf(name);
  if (index === -1) {
    return fallback;
  }
  const value = ARGS[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${name} 需要一个值`);
  }
  return value;
}

if (ARGS.includes("--help") || ARGS.includes("-h")) {
  console.log(`用法：node tools/build-dist.mjs [选项]

  --slim           不附带 Node.js，要求目标机器已安装 Node.js 20+
  --with-node      附带构建机当前的 node.exe（默认）
  --node <path>    指定要打包的 node.exe
  --version <v>    覆盖 package.json 中的版本
  --out <dir>      输出目录，默认 dist
  --no-zip         只生成目录，不生成 ZIP`);
  process.exit(0);
}

const slim = ARGS.includes("--slim");
const withNode = !slim;
const version = String(option("--version", PACKAGE.version)).replace(/^v/, "");
const outRoot = path.resolve(ROOT, option("--out", "dist"));
const makeZip = !ARGS.includes("--no-zip");
if (withNode && process.platform !== "win32") {
  throw new Error("便携版只能在 Windows 上构建；跨平台请使用 --slim");
}
if (process.versions.node.split(".").map(Number)[0] < 20) {
  throw new Error("构建需要 Node.js 20 或更新版本");
}

const platform = "windows-x64";
const suffix = withNode ? "" : "-slim";
const folderName = `igpu-draw-${version}-${platform}${suffix}`;
const target = path.join(outRoot, folderName);
const archive = path.join(outRoot, `${folderName}.zip`);
const included = ["server", "public", "docs", "tools", "README.md"];

function copyTree(source, destination, relative = "") {
  if (!statSync(source).isDirectory()) {
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(source, destination);
    return;
  }
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    const child = path.join(relative, name).replace(/\\/g, "/");
    if (child === "tools/build-dist.mjs") {
      continue;
    }
    copyTree(path.join(source, name), path.join(destination, name), child);
  }
}

const batch = [
  "@echo off",
  "chcp 65001 >nul",
  "setlocal",
  "title iGPU Draw",
  "cd /d \"%~dp0\"",
  "",
  "if not defined PORT set \"PORT=8765\"",
  "if not defined MODEL_DIR set \"MODEL_DIR=%~dp0models\"",
  "if not defined IGPU_DRAW_ENGINES set \"IGPU_DRAW_ENGINES=%~dp0engines\"",
  "if not defined IGPU_DRAW_RESULTS set \"IGPU_DRAW_RESULTS=%~dp0results\"",
  "if not defined IGPU_DRAW_CONFIG set \"IGPU_DRAW_CONFIG=%~dp0config\"",
  "",
  "set \"NODE=node\"",
  "if exist \"%~dp0node.exe\" set \"NODE=%~dp0node.exe\"",
  "if not exist \"%~dp0node.exe\" (",
  "  where node >nul 2>nul",
  "  if errorlevel 1 (",
  "    echo Node.js 20 or newer is required. Install Node.js or use the portable build.",
  "    pause",
  "    exit /b 1",
  "  )",
  ")",
  "",
  "start \"\" /b powershell.exe -NoProfile -WindowStyle Hidden -Command \"for($i=0;$i -lt 120;$i++){try{(Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/' -TimeoutSec 1)|Out-Null;Start-Process 'http://127.0.0.1:%PORT%';break}catch{Start-Sleep -Milliseconds 500}}\"",
  "\"%NODE%\" server\\index.mjs",
  "",
].join("\r\n");

function writeQuickstart() {
  writeFileSync(path.join(target, "QUICKSTART.txt"), [
    `iGPU Draw ${version}`,
    "",
    "1. 双击 start.cmd。",
    "2. 模型放在 models/；也可以在模型页签从站点下载或导入。",
    "3. 引擎放在 engines/；也可以在引擎面板安装。",
    "4. 首次启动后打开 http://127.0.0.1:8765。",
    "",
    withNode ? "本包附带 Node.js，无需另装。" : "本包要求系统已安装 Node.js 20 或更新版本。",
    "模型权重、引擎运行时不包含在分发包内。",
    "",
  ].join("\r\n"));
}

function runPowerShell(script) {
  execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { stdio: "inherit" });
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const item of included) {
  const source = path.join(ROOT, item);
  if (existsSync(source)) {
    copyTree(source, path.join(target, item), item);
  }
}
for (const directory of ["models", "engines", "config", "results"]) {
  mkdirSync(path.join(target, directory), { recursive: true });
  writeFileSync(path.join(target, directory, ".keep"), "");
}
writeFileSync(path.join(target, "start.cmd"), batch, "utf8");
writeQuickstart();
writeFileSync(
  path.join(target, "package.json"),
  `${JSON.stringify({ name: PACKAGE.name, version, private: true, engines: PACKAGE.engines }, null, 2)}\n`,
  "utf8",
);

if (withNode) {
  const nodeSource = path.resolve(option("--node", process.execPath));
  if (!existsSync(nodeSource)) {
    throw new Error(`找不到 node.exe：${nodeSource}`);
  }
  cpSync(nodeSource, path.join(target, "node.exe"));
  const license = ["LICENSE", "LICENSE.txt", "license.txt"]
    .map((name) => path.join(path.dirname(nodeSource), name))
    .find((file) => existsSync(file));
  if (license === undefined) {
    console.warn("警告：没有找到 Node.js 的 LICENSE，分发包未附运行时许可证");
  } else {
    mkdirSync(path.join(target, "THIRD_PARTY_NOTICES"), { recursive: true });
    cpSync(license, path.join(target, "THIRD_PARTY_NOTICES", "Node.js-LICENSE.txt"));
  }
}

if (makeZip) {
  mkdirSync(outRoot, { recursive: true });
  rmSync(archive, { force: true });
  const source = `${target.replace(/'/g, "''")}\\*`;
  runPowerShell(`Compress-Archive -Path '${source}' -DestinationPath '${archive.replace(/'/g, "''")}' -Force`);
  const digest = await sha256(archive);
  writeFileSync(`${archive}.sha256`, `${digest}  ${path.basename(archive)}\n`, "utf8");
  console.log(`压缩包：${archive}`);
  console.log(`压缩包 SHA-256：${digest}`);
}

console.log(`已生成：${target}`);

