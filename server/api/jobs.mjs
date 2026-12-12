import { activeJobView, cancelJob, jobView } from "../generation/jobs.mjs";
import { get, post } from "./define.mjs";

export const routes = [
  get(/^\/api\/jobs\/active$/, () => ({ job: activeJobView() })),
  get(/^\/api\/job\/([^/]+)$/, (match, request, url) => jobView(match[1], url.searchParams.get("preview"))),
  post(/^\/api\/cancel\/([^/]+)$/, (match) => cancelJob(match[1])),
];
