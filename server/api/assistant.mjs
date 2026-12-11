import { streamDrawAssistant } from "../assistant/draw.mjs";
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
];
