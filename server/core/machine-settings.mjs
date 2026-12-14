// 本机设置：引擎路径与 ComfyUI 启动参数。
//
// 这些设置不属于任何账号，保存在 machine_settings 表中。

import { db } from "./database.mjs";

export function readMachineSetting(key, fallback = null) {
  const row = db().prepare("SELECT data FROM machine_settings WHERE key = ?").get(key);
  return row === undefined ? fallback : JSON.parse(row.data);
}

export function writeMachineSetting(key, value) {
  db().prepare(`
    INSERT INTO machine_settings (key, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), Date.now());
}

export function deleteMachineSetting(key) {
  db().prepare("DELETE FROM machine_settings WHERE key = ?").run(key);
}
