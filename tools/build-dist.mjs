// 构建分发目录与压缩包。
//
// 默认生成带 Node.js 运行时的便携版；--slim 生成依赖系统 Node.js 的精简版。
// 目标系统默认是当前系统，也可以用 --target 指定；跨平台构建必须使用 --slim。
// 构建只包含代码与静态资源，不包含模型、引擎、结果、配置或下载缓存。

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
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
const UNIX_START = readFileSync(path.join(ROOT, "tools", "dist-start.sh"), "utf8");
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

  --slim           不附带 Node.js，要求目标机器已安装 Node.js 24+
  --with-node      附带构建机当前的 Node.js（默认）
  --node <path>    指定要打包的 Node.js 可执行文件
  --target <os>    win32、linux 或 darwin，默认当前系统
  --version <v>    覆盖 package.json 中的版本
  --out <dir>      输出目录，默认 dist
  --no-zip         只生成目录，不生成压缩包`);
  process.exit(0);
}

const slim = ARGS.includes("--slim");
const withNode = !slim;
const version = String(option("--version", PACKAGE.version)).replace(/^v/, "");
const targetOS = option("--target", process.platform);
if (!["win32", "linux", "darwin"].includes(targetOS)) {
  throw new Error(`不支持的构建目标：${targetOS}`);
}
const outRoot = path.resolve(ROOT, option("--out", "dist"));
const makeZip = !ARGS.includes("--no-zip");
if (withNode && targetOS !== process.platform) {
  throw new Error("跨平台构建不能附带当前系统的 Node.js，请使用 --slim");
}
if (process.versions.node.split(".").map(Number)[0] < 24) {
  throw new Error("构建需要 Node.js 24 或更新版本");
}

const isWindows = targetOS === "win32";
const arch = process.arch === "arm64" ? "arm64" : "x64";
const platform = `${targetOS === "win32" ? "windows" : targetOS === "darwin" ? "macos" : "linux"}-${arch}`;
const suffix = withNode ? "" : "-slim";
const folderName = `igpu-draw-${version}-${platform}${suffix}`;
const target = path.join(outRoot, folderName);
const archive = path.join(outRoot, `${folderName}.${isWindows ? "zip" : "tar.gz"}`);
const nodeName = isWindows ? "node.exe" : "node";
const included = ["server", "public", "docs", "tools", "README.md", ".env.example"];

function copyTree(source, destination, relative = "") {
  if (!statSync(source).isDirectory()) {
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(source, destination);
    return;
  }
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    const child = path.join(relative, name).replace(/\\/g, "/");
    if (child === "tools/build-dist.mjs" || child === "tools/dist-start.sh") {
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
  "if not defined HOST set \"HOST=127.0.0.1\"",
  "if not defined MODEL_DIR set \"MODEL_DIR=%~dp0models\"",
  "if not defined IGPU_DRAW_ENGINES set \"IGPU_DRAW_ENGINES=%~dp0engines\"",
  "if not defined IGPU_DRAW_DATA set \"IGPU_DRAW_DATA=%~dp0data\"",
  "",
  "set \"NODE=node\"",
  "if exist \"%~dp0node.exe\" set \"NODE=%~dp0node.exe\"",
  "if not exist \"%~dp0node.exe\" (",
  "  where node >nul 2>nul",
  "  if errorlevel 1 (",
  "    echo Node.js 24 or newer is required. Install Node.js or use the portable build.",
  "    pause",
  "    exit /b 1",
  "  )",
  ")",
  "",
  "set \"PORT=8765\"",
  "for /f \"delims=\" %%P in ('\"%NODE%\" tools\\env-port.mjs 2^>nul') do set \"PORT=%%P\"",
  "if not defined PORT set \"PORT=8765\"",
  "",
  "start \"\" /b powershell.exe -NoProfile -WindowStyle Hidden -Command \"for($i=0;$i -lt 120;$i++){try{(Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/' -TimeoutSec 1)|Out-Null;Start-Process 'http://127.0.0.1:%PORT%';break}catch{Start-Sleep -Milliseconds 500}}\"",
  "\"%NODE%\" server\\index.mjs",
  "",
].join("\r\n");

function writeQuickstart() {
  writeFileSync(path.join(target, "QUICKSTART.txt"), [
    `iGPU Draw ${version}`,
    "",
    isWindows ? "1. 双击 start.cmd。" : "1. 运行 chmod +x start.sh && ./start.sh。",
    "2. 模型放在 models/；也可以在模型页签从站点下载或导入。",
    "3. 引擎放在 engines/；也可以在引擎面板安装。",
    "4. 首次启动后按启动脚本打开的地址访问。",
    "5. 需要自定义配置时复制 .env.example 为 .env 后修改。",
    "",
    withNode ? "本包附带 Node.js，无需另装。" : "本包要求系统已安装 Node.js 24 或更新版本。",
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
for (const directory of ["models", "engines", "data"]) {
  mkdirSync(path.join(target, directory), { recursive: true });
  writeFileSync(path.join(target, directory, ".keep"), "");
}
if (isWindows) {
  writeFileSync(path.join(target, "start.cmd"), batch, "utf8");
} else {
  writeFileSync(path.join(target, "start.sh"), UNIX_START, "utf8");
  chmodSync(path.join(target, "start.sh"), 0o755);
}
writeQuickstart();
writeFileSync(
  path.join(target, "package.json"),
  `${JSON.stringify({ name: PACKAGE.name, version, private: true, engines: PACKAGE.engines }, null, 2)}\n`,
  "utf8",
);

if (withNode) {
  const nodeSource = path.resolve(option("--node", process.execPath));
  if (!existsSync(nodeSource)) {
    throw new Error(`找不到 Node.js 可执行文件：${nodeSource}`);
  }
  cpSync(nodeSource, path.join(target, nodeName));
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
  if (isWindows) {
    const source = `${target.replace(/'/g, "''")}\\*`;
    runPowerShell(`Compress-Archive -Path '${source}' -DestinationPath '${archive.replace(/'/g, "''")}' -Force`);
  } else {
    const result = spawnSync("tar", ["-czf", archive, "-C", target, "."], { encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`打包失败：${String(result.stderr ?? "").trim()}`);
    }
  }
  const digest = await sha256(archive);
  writeFileSync(`${archive}.sha256`, `${digest}  ${path.basename(archive)}\n`, "utf8");
  console.log(`压缩包：${archive}`);
  console.log(`压缩包 SHA-256：${digest}`);
}

console.log(`已生成：${target}`);

