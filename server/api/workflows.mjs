import { readJsonBody } from "../core/http.mjs";
import { copyWorkflow, deleteUserWorkflow, importWorkflow, listWorkflows, workflowDetail } from "../workflows/index.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/workflows$/,
    handle: () => ({ items: listWorkflows() }),
  },
  {
    method: "GET",
    pattern: /^\/api\/workflows\/([^/]+)$/,
    handle: (match) => workflowDetail(decodeURIComponent(match[1])),
  },
  {
    method: "POST",
    pattern: /^\/api\/workflows\/copy$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return copyWorkflow(body.name);
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/workflows\/import$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      const raw = body.workflow;
      const wrapped = raw !== null
        && typeof raw === "object"
        && raw.workflow !== null
        && typeof raw.workflow === "object";
      return importWorkflow({
        name: body.name,
        workflow: wrapped ? raw.workflow : raw,
        meta: wrapped ? raw.meta ?? null : body.meta ?? null,
        replace: body.replace === true,
      });
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/workflows\/delete$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return deleteUserWorkflow(body.name);
    },
  },
];
