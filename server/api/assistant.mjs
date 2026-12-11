import { assistantModels, streamDrawAssistant, testAssistant } from "../assistant/draw.mjs";
import { readJsonBody } from "../core/http.mjs";

export const routes = [
    {
    method: "POST",
    pattern: /^\/api\/assistant\/draw\/stream$/,
    handle: async (match, request, url, response) => {
      await streamDrawAssistant(await readJsonBody(request), response);
      return undefined;
    },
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
