// TheNoise 的 LoRA 聚合目录：每个配置目录对应一个带序号的下级联接。
//
// TheNoise 只接受一个 --lora-dir，但会递归扫描子目录；聚合目录让多个
// 物理目录可以同时出现在一次运行中。联接由本模块维护，不写入用户目录。

import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { LORA_DIRS, TMP_DIR } from "../core/paths.mjs";
import { canonicalFsPath } from "../core/platform.mjs";

const AGGREGATE = path.join(TMP_DIR, "thenoise-loras");

function canonical(value) {
  return canonicalFsPath(value);
}

function ensureLink(link, target) {
  mkdirSync(target, { recursive: true });
  mkdirSync(path.dirname(link), { recursive: true });
  let stats = null;
  try {
    stats = lstatSync(link);
  } catch {
    stats = null;
  }
  if (stats !== null) {
    let resolved = null;
    try {
      resolved = realpathSync(link);
    } catch {
      resolved = null;
    }
    if (resolved !== null && canonical(resolved) === canonical(target)) {
      return;
    }
    // 聚合目录由工作台管理；配置变化后重建链接，避免残留旧目录顺序。
    if (stats.isSymbolicLink()) {
      unlinkSync(link);
    } else {
      rmdirSync(link);
    }
  }

  if (process.platform === "win32") {
    const result = spawnSync("cmd.exe", ["/c", "mklink", "/J", link, target], {
      windowsHide: true,
      encoding: "utf8",
    });
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || result.error?.message || "").trim();
      throw new Error(`无法创建 TheNoise 的 LoRA 目录联接：${detail === "" ? "mklink 执行失败" : detail}`);
    }
  } else {
    symlinkSync(target, link, "dir");
  }

  const resolved = realpathSync(link);
  if (canonical(resolved) !== canonical(target)) {
    throw new Error("TheNoise 的 LoRA 目录联接指向了错误的位置");
  }
}

export function ensureNoiseLoraDir() {
  mkdirSync(AGGREGATE, { recursive: true });
  for (const [index, directory] of LORA_DIRS.entries()) {
    ensureLink(path.join(AGGREGATE, String(index)), directory);
  }
  for (const name of readdirSync(AGGREGATE)) {
    if (/^\d+$/.test(name) && Number(name) >= LORA_DIRS.length) {
      const link = path.join(AGGREGATE, name);
      if (lstatSync(link).isSymbolicLink()) {
        unlinkSync(link);
      } else {
        rmdirSync(link);
      }
    }
  }
  return AGGREGATE;
}
