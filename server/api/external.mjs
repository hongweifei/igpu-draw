import { generateExternalModel } from "../generation/external.mjs";
import { externalModelsView, saveExternalModels } from "../models/external.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/external-models$/, () => externalModelsView()),
  postJson(/^\/api\/external-models\/save$/, (body) => saveExternalModels(body)),
  postJson(/^\/api\/external\/generate$/, (body) => generateExternalModel(body)),
];
