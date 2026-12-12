import { copyWorkflow, deleteUserWorkflow, importWorkflow, listWorkflows, workflowDetail } from "../workflows/index.mjs";
import { get, postJson } from "./define.mjs";

function importPayload(body) {
  const raw = body.workflow;
  const wrapped = raw !== null
    && typeof raw === "object"
    && raw.workflow !== null
    && typeof raw.workflow === "object";
  return {
    name: body.name,
    workflow: wrapped ? raw.workflow : raw,
    meta: wrapped ? raw.meta ?? null : body.meta ?? null,
    replace: body.replace === true,
  };
}

export const routes = [
  get(/^\/api\/workflows$/, () => ({ items: listWorkflows() })),
  get(/^\/api\/workflows\/([^/]+)$/, (match) => workflowDetail(decodeURIComponent(match[1]))),
  postJson(/^\/api\/workflows\/copy$/, (body) => copyWorkflow(body.name)),
  postJson(/^\/api\/workflows\/import$/, (body) => importWorkflow(importPayload(body))),
  postJson(/^\/api\/workflows\/delete$/, (body) => deleteUserWorkflow(body.name)),
];
