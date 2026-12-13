import { generateOnlineModel } from "../generation/online.mjs";
import { onlineModelsView, saveOnlineModels } from "../models/online.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/online-models$/, () => onlineModelsView()),
  postJson(/^\/api\/online-models\/save$/, (body) => saveOnlineModels(body)),
  postJson(/^\/api\/online\/generate$/, (body) => generateOnlineModel(body)),
];
