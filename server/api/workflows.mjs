import { readJsonBody } from "../http.mjs";
import { deleteUserWorkflow, importWorkflow, listWorkflows } from "../workflows.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/workflows$/,
    handle: () => ({ items: listWorkflows() }),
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
