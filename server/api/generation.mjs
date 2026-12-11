import { findPreset } from "../catalog.mjs";
import { unloadModel } from "../backends/status.mjs";
import { submit, submitLoad } from "../generation.mjs";
import { readJsonBody } from "../http.mjs";

export const routes = [
  {
    method: "POST",
    pattern: /^\/api\/load$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      const preset = findPreset(body.preset);
      return submitLoad(preset, body.channel ?? preset.channel);
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/unload$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return unloadModel(body.channel ?? null);
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/generate$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return submit(findPreset(body.preset), body.options ?? {});
    },
  },
];
