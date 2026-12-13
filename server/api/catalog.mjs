import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { runtimeStatus } from "../backends/status.mjs";
import { catalogView } from "../models/catalog.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { get } from "./define.mjs";

export const routes = [
  get(/^\/api\/catalog$/, async () => withReadiness(catalogView(sdPaths()))),
  get(/^\/api\/status$/, () => runtimeStatus()),
];
