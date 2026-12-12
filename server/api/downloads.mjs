import { clearFinished, listTasks, pauseAll, resumeAll, taskAction } from "../downloads/index.mjs";
import { get, post } from "./define.mjs";

export const routes = [
  get(/^\/api\/downloads$/, () => ({ tasks: listTasks() })),
  post(/^\/api\/downloads\/clear$/, () => clearFinished()),
  post(/^\/api\/downloads\/pause-all$/, () => pauseAll()),
  post(/^\/api\/downloads\/resume-all$/, () => resumeAll()),
  post(/^\/api\/downloads\/([^/]+)\/([^/]+)$/, (match) => taskAction(match[1], match[2])),
];
