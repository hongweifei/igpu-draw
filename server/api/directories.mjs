// 模型与 LoRA 目录设置：机器级配置，保存后立即刷新资源索引。

import {
  directoriesView,
  resetDirectorySettings,
  saveDirectorySettings,
} from "../core/directories.mjs";
import { invalidateThenoiseModelFiles } from "../models/presets/thenoise.mjs";
import { scanLoraResources, scanModelResources } from "../resources/index.mjs";
import { get, postJson } from "./define.mjs";

const ADMIN = { admin: true };

async function refreshIndexes() {
  invalidateThenoiseModelFiles();
  await Promise.all([
    scanModelResources({ force: true }),
    scanLoraResources({ force: true }),
  ]);
}

export const routes = [
  get(/^\/api\/directories$/, () => directoriesView(), ADMIN),
  postJson(/^\/api\/directories\/save$/, async (body) => {
    const view = saveDirectorySettings(body);
    await refreshIndexes();
    return view;
  }, ADMIN),
  postJson(/^\/api\/directories\/reset$/, async () => {
    const view = resetDirectorySettings();
    await refreshIndexes();
    return view;
  }, ADMIN),
];
