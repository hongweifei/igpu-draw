import { unloadModel } from "../backends/status.mjs";
import { submit, submitLoad } from "../generation/index.mjs";
import { findPreset } from "../models/catalog.mjs";
import { postJson } from "./define.mjs";

export const routes = [
  postJson(/^\/api\/load$/, (body) => {
    const preset = findPreset(body.preset);
    return submitLoad(preset, body.channel ?? preset.channel);
  }, { admin: true }),
  postJson(/^\/api\/unload$/, (body) => unloadModel(body.channel ?? null), { admin: true }),
  postJson(/^\/api\/generate$/, (body) => submit(findPreset(body.preset), body.options ?? {})),
];
