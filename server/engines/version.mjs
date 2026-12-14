// 引擎版本：读取本地安装版本、查询最新发行版并判断是否需要更新。
//
// 新版安装会写入 .igpu-draw-engine.json；已有安装没有清单时，从各引擎自带的
// 版本文件读取。ComfyUI 由 ComfyUI Desktop 管理，只展示本地版本。

import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ENGINES, ENGINE_MANIFEST, locateEngine } from "./registry.mjs";
import { resolveInstall } from "./installer.mjs";
import { latestThennoiseRelease } from "./thenoise-release.mjs";

const commandCache = new Map();

function readManifest(directory) {
  try {
    const parsed = JSON.parse(readFileSync(path.join(directory, ENGINE_MANIFEST), "utf8"));
    return parsed !== null && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parsedVersion(text) {
  const value = String(text ?? "").trim();
  const match = /(\d+)\.(\d+)(?:\.(\d+))?(?:-(alpha|beta|rc|pre|dev)\.?(\d+))?/i.exec(value);
  if (match === null) {
    return null;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)],
    stage: match[4]?.toLowerCase() ?? "",
    stageNumber: Number(match[5] ?? 0),
  };
}

export function displayVersion(text) {
  const value = String(text ?? "").trim();
  if (value === "") {
    return "";
  }
  const parsed = parsedVersion(value);
  if (parsed === null) {
    return value.replace(/^v/i, "");
  }
  return `${parsed.core.join(".")}${parsed.stage === "" ? "" : `-${parsed.stage}.${parsed.stageNumber}`}`;
}

function readVersionFile(engine, directory) {
  if (engine.versionFile === undefined) {
    return "";
  }
  const file = path.join(directory, engine.versionFile);
  try {
    const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (engine.versionPattern !== undefined) {
      const match = engine.versionPattern.exec(text);
      if (match !== null) {
        return match[1].trim();
      }
    }
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
    // BUILD-INFO.txt 这类说明文件的首行可能不是版本；取第一条能解析出版本的行。
    const versioned = lines.find((line) => parsedVersion(line) !== null);
    if (versioned !== undefined) {
      return versioned;
    }
    return engine.versionPattern === undefined ? lines[0] ?? "" : "";
  } catch {
    return "";
  }
}

function readCommandVersion(engine, directory) {
  if (engine.versionCommand === undefined) {
    return "";
  }
  const executable = path.join(directory, engine.marker);
  try {
    const info = statSync(executable);
    const key = `${executable}:${info.mtimeMs}`;
    const cached = commandCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const result = spawnSync(executable, engine.versionCommand, {
      cwd: directory,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });
    const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    const match = engine.versionCommandPattern === undefined ? null : engine.versionCommandPattern.exec(text);
    const value = match === null ? text.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "" : match[1];
    commandCache.set(key, value);
    return value;
  } catch {
    return "";
  }
}

export function installedVersion(engine, directory) {
  if (directory === null) {
    return { version: "", source: null };
  }
  if (engine.versionFromDirectory === true) {
    return { version: displayVersion(path.basename(directory)), source: "安装目录" };
  }
  const manifest = readManifest(directory);
  if (manifest !== null && typeof manifest.version === "string" && manifest.version !== "") {
    return { version: displayVersion(manifest.version), source: "安装记录" };
  }
  const fromFile = readVersionFile(engine, directory);
  if (fromFile !== "") {
    return { version: displayVersion(fromFile), source: "版本文件" };
  }
  const fromCommand = readCommandVersion(engine, directory);
  if (fromCommand !== "") {
    return { version: displayVersion(fromCommand), source: "程序版本" };
  }
  return { version: "", source: null };
}

function normalized(value) {
  return String(value ?? "").trim().replace(/^v/i, "").toLowerCase();
}

// 只比较可解析的语义版本；无法解析时比较规范化后的完整文本。
export function isNewer(latest, current) {
  const next = String(latest ?? "").trim();
  const now = String(current ?? "").trim();
  if (next === "") {
    return false;
  }
  if (now === "") {
    return true;
  }
  const left = parsedVersion(next);
  const right = parsedVersion(now);
  if (left !== null && right !== null) {
    for (let index = 0; index < left.core.length; index += 1) {
      if (left.core[index] !== right.core[index]) {
        return left.core[index] > right.core[index];
      }
    }
    const stageRank = { dev: 0, alpha: 1, beta: 2, pre: 3, rc: 4, "": 5 };
    const leftRank = stageRank[left.stage] ?? 0;
    const rightRank = stageRank[right.stage] ?? 0;
    if (leftRank !== rightRank) {
      return leftRank > rightRank;
    }
    return left.stageNumber > right.stageNumber;
  }
  return normalized(next) !== normalized(now);
}

export async function checkEngineVersions() {
  const results = await Promise.all(ENGINES.map(async (engine) => {
    const location = locateEngine(engine);
    const current = installedVersion(engine, location?.directory ?? null);
    const base = {
      id: engine.id,
      current: current.version,
      currentSource: current.source,
      latest: "",
      latestLabel: "",
      installed: location !== null,
      installable: engine.install !== null,
      managed: engine.managedLabel ?? (engine.id === "comfyui" ? "ComfyUI Desktop" : ""),
      updateAvailable: false,
      error: null,
    };
    if (location === null) {
      return base;
    }
    if (engine.id === "comfyui" || engine.id === "openvino" || engine.onDemand === true) {
      return base;
    }
    try {
      const latest = engine.id === "thenoise"
        ? await latestThennoiseRelease()
        : await resolveInstall(engine);
      const version = String(latest.version ?? latest.label ?? "");
      return {
        ...base,
        latest: displayVersion(version),
        latestLabel: String(latest.label ?? version),
        updateAvailable: isNewer(version, current.version),
      };
    } catch (error) {
      return { ...base, error: error instanceof Error ? error.message : String(error) };
    }
  }));
  return { engines: results };
}
