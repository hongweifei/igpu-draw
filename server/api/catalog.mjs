import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { catalogView } from "../catalog.mjs";
import { runtimeStatus } from "../backends/status.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/catalog$/,
    handle: () => catalogView(sdPaths()),
  },
  {
    method: "GET",
    pattern: /^\/api\/status$/,
    handle: () => runtimeStatus(),
  },
];
