import { engineAction, enginesView } from "../engines/actions.mjs";
import { checkEngineVersions } from "../engines/version.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/engines$/, () => enginesView()),
  get(/^\/api\/engines\/versions$/, () => checkEngineVersions()),
  postJson(
    /^\/api\/engines\/([^/]+)\/([^/]+)$/,
    (body, { match }) => engineAction(match[1], match[2], body),
    { admin: true },
  ),
];
