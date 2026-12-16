import { clearFinished, listTasks, pauseAll, resumeAll, taskAction } from "../downloads/manager.mjs";
import { get, post } from "./define.mjs";

export const routes = [
  get(/^\/api\/downloads$/, () => ({ tasks: listTasks() }), { admin: true }),
  post(/^\/api\/downloads\/clear$/, () => clearFinished(), { admin: true }),
  post(/^\/api\/downloads\/pause-all$/, () => pauseAll(), { admin: true }),
  post(/^\/api\/downloads\/resume-all$/, () => resumeAll(), { admin: true }),
  post(/^\/api\/downloads\/([^/]+)\/([^/]+)$/, (match) => taskAction(match[1], match[2]), { admin: true }),
];
