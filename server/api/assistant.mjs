import { assistantModels, enhancePrompt, testAssistant } from "../enhance.mjs";
import { readJsonBody } from "../http.mjs";

export const routes = [
  {
    method: "POST",
    pattern: /^\/api\/enhance$/,
    handle: async (match, request) => enhancePrompt(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/assistant\/models$/,
    handle: async (match, request) => assistantModels(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/assistant\/test$/,
    handle: async (match, request) => testAssistant(await readJsonBody(request)),
  },
];
