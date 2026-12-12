import { readJsonBody } from "../core/http.mjs";
import { channelLoras } from "../loras/index.mjs";
import { deleteLora, loraManagerView } from "../loras/manage.mjs";
import { downloadStates, searchLoras, startDownload } from "../loras/site.mjs";
import { downloadDefaultLoras } from "../loras/vigenflow-downloads.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/loras$/,
    handle: (match, request, url) => channelLoras(
      url.searchParams.get("channel") ?? "comfyui",
      url.searchParams.get("model") ?? "",
    ),
  },
  {
    method: "GET",
    pattern: /^\/api\/loras\/manage$/,
    handle: () => loraManagerView(),
  },
  {
    method: "POST",
    pattern: /^\/api\/loras\/delete$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return deleteLora(body.path);
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/loras\/site\/search$/,
    handle: (match, request, url) => searchLoras({
      query: url.searchParams.get("query") ?? "",
      sort: url.searchParams.get("sort") ?? "",
      period: url.searchParams.get("period") ?? "",
      baseModels: url.searchParams.get("baseModels") ?? "",
      content: url.searchParams.get("content") ?? "sfw",
      proxy: url.searchParams.get("proxy") !== "false",
      cursor: url.searchParams.get("cursor") ?? "",
      vigenflowModel: url.searchParams.get("vigenflowModel") ?? "",
    }),
  },
  {
    method: "POST",
    pattern: /^\/api\/loras\/site\/download$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return startDownload(body.versionId, body.token, {
        allowMirror: body.allowMirror === true,
        channel: body.channel ?? "",
        model: body.model ?? "",
        fileName: body.fileName ?? "",
      });
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/loras\/vigenflow\/download$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return { tasks: await downloadDefaultLoras(body.model, body.file ?? "") };
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/loras\/site\/downloads$/,
    handle: () => downloadStates(),
  },
];
