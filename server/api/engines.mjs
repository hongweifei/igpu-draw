import { readJsonBody } from "../core/http.mjs";
import { engineAction, enginesView } from "../engines/actions.mjs";
import { checkEngineVersions } from "../engines/version.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/engines$/,
    handle: () => enginesView(),
  },
  {
    method: "GET",
    pattern: /^\/api\/engines\/versions$/,
    handle: () => checkEngineVersions(),
  },
  {
    method: "POST",
    pattern: /^\/api\/engines\/([^/]+)\/([^/]+)$/,
    handle: async (match, request) => engineAction(match[1], match[2], await readJsonBody(request)),
  },
];
