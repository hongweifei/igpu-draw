// 运行设置接口：管理员读取、保存与恢复机器级运行配置。

import {
  resetRuntimeSettings,
  runtimeSettings,
  runtimeSettingsView,
  saveRuntimeSettings,
} from "../core/runtime-settings.mjs";
import { startNodeLinkClient } from "../nodes/link-client.mjs";
import { get, postJson } from "./define.mjs";

const ADMIN = { admin: true };

function linkSignature(settings) {
  return JSON.stringify(settings.nodeLink);
}

export const routes = [
  get(/^\/api\/runtime$/, () => runtimeSettingsView(), ADMIN),
  postJson(/^\/api\/runtime\/save$/, (body) => {
    const previous = linkSignature(runtimeSettings());
    const view = saveRuntimeSettings(body);
    if (linkSignature(view.settings) !== previous) {
      startNodeLinkClient();
    }
    return view;
  }, ADMIN),
  postJson(/^\/api\/runtime\/reset$/, () => {
    const previous = linkSignature(runtimeSettings());
    const view = resetRuntimeSettings();
    if (linkSignature(view.settings) !== previous) {
      startNodeLinkClient();
    }
    return view;
  }, ADMIN),
];
