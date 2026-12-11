import { activeJobView, cancelJob, jobView } from "../generation/jobs.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/jobs\/active$/,
    handle: () => ({ job: activeJobView() }),
  },
  {
    method: "GET",
    pattern: /^\/api\/job\/([^/]+)$/,
    handle: (match, request, url) => jobView(match[1], url.searchParams.get("preview")),
  },
  {
    method: "POST",
    pattern: /^\/api\/cancel\/([^/]+)$/,
    handle: (match) => cancelJob(match[1]),
  },
];
