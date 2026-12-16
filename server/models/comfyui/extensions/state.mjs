// ComfyUI 扩展安装状态：同一时间只允许一个扩展安装，状态供状态视图与安装动作读取。

import { clampError, lastLine } from "../process.mjs";
import { idleInstallState } from "./runtime.mjs";

let current = { id: "", ...idleInstallState() };

export function currentInstallState() {
  return current;
}

export function replaceInstallState(value) {
  current = value;
}

export function setState(patch) {
  current = { ...current, ...patch };
  if (typeof current.detail === "string") {
    current.detail = lastLine(current.detail);
  }
  if (typeof current.error === "string") {
    current.error = clampError(current.error);
  }
}
