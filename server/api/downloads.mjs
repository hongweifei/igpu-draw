import { clearFinished, listTasks, pauseAll, resumeAll, taskAction } from "../downloads/index.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/downloads$/,
    handle: () => ({ tasks: listTasks() }),
  },
  {
    method: "POST",
    pattern: /^\/api\/downloads\/clear$/,
    handle: () => clearFinished(),
  },
  {
    method: "POST",
    pattern: /^\/api\/downloads\/pause-all$/,
    handle: () => pauseAll(),
  },
  {
    method: "POST",
    pattern: /^\/api\/downloads\/resume-all$/,
    handle: () => resumeAll(),
  },
  {
    method: "POST",
    pattern: /^\/api\/downloads\/([^/]+)\/([^/]+)$/,
    handle: (match) => taskAction(match[1], match[2]),
  },
];
