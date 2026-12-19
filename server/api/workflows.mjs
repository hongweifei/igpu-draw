import {
  copyWorkflow,
  createWorkflow,
  deleteUserWorkflow,
  importWorkflow,
  listWorkflows,
  renameWorkflow,
  updateWorkflow,
  validateWorkflowInput,
  workflowDetail,
  workflowMetadataShape,
  workflowScaffolds,
} from "../workflows/index.mjs";
import { applyWorkflowTemplate, listModelTemplates, modelTemplateDetail } from "../workflows/templates.mjs";
import { attachmentHeaders } from "../core/http.mjs";
import { get, postJson } from "./define.mjs";

const ADMIN = { admin: true };

function mutation(handler) {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error.status === undefined) {
        error.status = 400;
      }
      throw error;
    }
  };
}

function importPayload(body) {
  const raw = body.workflow;
  const wrapped = raw !== null
    && typeof raw === "object"
    && raw.workflow !== null
    && typeof raw.workflow === "object";
  const payload = {
    name: body.name,
    workflow: wrapped ? raw.workflow : raw,
    meta: wrapped ? raw.meta ?? null : body.meta ?? null,
    replace: body.replace === true,
  };
  for (const key of ["metadata", "title", "description", "channel", "family", "modes", "tags"]) {
    if (body[key] !== undefined) {
      payload[key] = body[key];
    } else if (wrapped && raw[key] !== undefined) {
      payload[key] = raw[key];
    }
  }
  return payload;
}

export const routes = [
  get(/^\/api\/workflows$/, async () => {
    const templates = await listModelTemplates();
    return {
      items: listWorkflows(templates),
      templates,
      scaffolds: workflowScaffolds(),
      ...workflowMetadataShape(),
    };
  }),
  get(/^\/api\/workflows\/scaffolds$/, () => ({
    items: workflowScaffolds(),
    ...workflowMetadataShape(),
  })),
  get(/^\/api\/workflows\/templates$/, async () => ({ items: await listModelTemplates() })),
  get(/^\/api\/workflows\/templates\/([^/]+)$/, async (match) => modelTemplateDetail(decodeURIComponent(match[1]))),
  postJson(/^\/api\/workflows\/templates\/apply$/, (body) => applyWorkflowTemplate(
    typeof body.id === "string" ? body.id : "",
    typeof body.mode === "string" && body.mode !== "" ? body.mode : null,
  )),
  get(/^\/api\/workflows\/([^/]+)\/download$/, async (match, request, url, response) => {
    const detail = workflowDetail(decodeURIComponent(match[1]), await listModelTemplates());
    const bytes = Buffer.from(
      `${JSON.stringify({ metadata: detail.metadata, meta: detail.meta, workflow: detail.workflow }, null, 2)}\n`,
      "utf8",
    );
    response.writeHead(200, attachmentHeaders(request, {
      fileName: detail.name,
      mime: "application/json",
      length: bytes.length,
    }));
    response.end(bytes);
    return undefined;
  }),
  get(/^\/api\/workflows\/([^/]+)$/, async (match) => workflowDetail(
    decodeURIComponent(match[1]),
    await listModelTemplates(),
  )),
  postJson(/^\/api\/workflows\/validate$/, (body) => validateWorkflowInput(body)),
  postJson(/^\/api\/workflows\/create$/, mutation((body) => createWorkflow(body)), ADMIN),
  postJson(/^\/api\/workflows\/update$/, mutation((body) => updateWorkflow(body)), ADMIN),
  postJson(/^\/api\/workflows\/rename$/, mutation((body) => renameWorkflow(body)), ADMIN),
  postJson(/^\/api\/workflows\/copy$/, mutation((body) => copyWorkflow(body.name, {
    targetName: body.newName ?? body.filename,
    title: body.title,
    metadata: body.metadata,
  })), ADMIN),
  postJson(/^\/api\/workflows\/import$/, mutation((body) => importWorkflow(importPayload(body))), ADMIN),
  postJson(/^\/api\/workflows\/delete$/, mutation((body) => deleteUserWorkflow(body.name)), ADMIN),
];
