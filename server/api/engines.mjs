import { readJsonBody } from "../http.mjs";
import { engineAction, enginesView } from "../engines/actions.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/engines$/,
    handle: () => enginesView(),
  },
  {
    method: "POST",
    pattern: /^\/api\/engines\/([^/]+)\/([^/]+)$/,
    handle: async (match, request) => engineAction(match[1], match[2], await readJsonBody(request)),
  },
];
