import { readJsonBody } from "../http.mjs";
import { runtimeStatus } from "../backends/status.mjs";
import { modelDetail, modelSiteDownloads, searchModels, startModelDownload } from "../models-site.mjs";
import { customModelWorkflows, customPresets, deleteCustomPreset, saveCustomPreset } from "../models/custom.mjs";
import { attachModelFile } from "../models/attach.mjs";
import { deleteModel, modelView } from "../models/inventory.mjs";
import { importModelFromPath, installCustomModel, installKnownModel, installRepositoryModel } from "../models/install.mjs";
import { importUpload } from "../models/import-upload.mjs";
import { bearerToken } from "./auth.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/models$/,
    handle: async () => {
      const [view, runtime] = await Promise.all([Promise.resolve(modelView()), runtimeStatus()]);
      return { ...view, loaded: runtime.loaded, engines: runtime.engines };
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/model-presets$/,
    handle: () => ({ items: customPresets(), workflows: customModelWorkflows() }),
  },
  {
    method: "POST",
    pattern: /^\/api\/model-presets\/save$/,
    handle: async (match, request) => saveCustomPreset(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/model-presets\/delete$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return deleteCustomPreset(body.id);
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/models\/site\/search$/,
    handle: (match, request, url) => searchModels(Object.fromEntries(url.searchParams), bearerToken(request)),
  },
  {
    method: "GET",
    pattern: /^\/api\/models\/site\/detail$/,
    handle: (match, request, url) => modelDetail(
      url.searchParams.get("id"),
      bearerToken(request),
      Object.fromEntries(url.searchParams),
    ),
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/site\/download$/,
    handle: async (match, request) => startModelDownload(await readJsonBody(request)),
  },
  {
    method: "GET",
    pattern: /^\/api\/models\/site\/downloads$/,
    handle: () => modelSiteDownloads(),
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/import$/,
    handle: async (match, request) => importModelFromPath(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/import-upload$/,
    handle: (match, request, url) => importUpload(request, url.searchParams),
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/attach$/,
    handle: async (match, request) => attachModelFile(await readJsonBody(request)),
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/install$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      if (body.id !== undefined) {
        return installKnownModel(body.id, body.root);
      }
      return body.repo === undefined ? installCustomModel(body) : installRepositoryModel(body);
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/models\/delete$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return deleteModel(body.root, body.path);
    },
  },
];
