import { readJsonBody } from "../core/http.mjs";
import { externalModelsView, saveExternalModels } from "../models/external.mjs";
import { generateExternalModel } from "../generation/external.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/external-models$/,
    handle: () => externalModelsView(),
  },
  {
    method: "POST",
    pattern: /^\/api\/external-models\/save$/,
    handle: async (match, request) => saveExternalModels(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/external\/generate$/,
    handle: async (match, request) => generateExternalModel(await readJsonBody(request)),
  },
];
