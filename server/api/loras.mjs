import { channelLoras } from "../loras/index.mjs";
import { deleteLora, loraManagerView } from "../loras/manage.mjs";
import { importLoraFromPath, importLoraUpload } from "../loras/import.mjs";
import { downloadStates, searchLoras, startDownload } from "../loras/site.mjs";
import { downloadLoras } from "../loras/vigenflow-downloads.mjs";
import { get, post, postJson } from "./define.mjs";

const ADMIN = { admin: true };

export const routes = [
  get(/^\/api\/loras$/, (match, request, url) => channelLoras(
    url.searchParams.get("channel") ?? "comfyui",
    url.searchParams.get("model") ?? "",
    {
      offset: url.searchParams.get("offset") ?? "0",
      limit: url.searchParams.get("limit") ?? "100",
      q: url.searchParams.get("q") ?? "",
      selected: url.searchParams.getAll("selected"),
      refresh: url.searchParams.get("refresh") === "1",
    },
  )),
  get(/^\/api\/loras\/manage$/, (match, request, url) => loraManagerView({
    offset: url.searchParams.get("offset") ?? "0",
    limit: url.searchParams.get("limit") ?? "100",
    q: url.searchParams.get("q") ?? "",
    refresh: url.searchParams.get("refresh") === "1",
  })),
  postJson(/^\/api\/loras\/delete$/, (body) => deleteLora(body.path), ADMIN),
  postJson(/^\/api\/loras\/import$/, (body) => importLoraFromPath(body)),
  post(/^\/api\/loras\/import-upload$/, (match, request, url) => importLoraUpload(request, url.searchParams)),
  get(/^\/api\/loras\/site\/search$/, (match, request, url) => searchLoras({
    query: url.searchParams.get("query") ?? "",
    sort: url.searchParams.get("sort") ?? "",
    period: url.searchParams.get("period") ?? "",
    baseModels: url.searchParams.get("baseModels") ?? "",
    content: url.searchParams.get("content") ?? "sfw",
    proxy: url.searchParams.get("proxy") !== "false",
    cursor: url.searchParams.get("cursor") ?? "",
    vigenflowModel: url.searchParams.get("vigenflowModel") ?? "",
  })),
  postJson(/^\/api\/loras\/site\/download$/, (body) => startDownload(body.versionId, body.token, {
    allowMirror: body.allowMirror === true,
    channel: body.channel ?? "",
    model: body.model ?? "",
    fileName: body.fileName ?? "",
  }), ADMIN),
  postJson(/^\/api\/loras\/vigenflow\/download$/, async (body) => ({
    tasks: await downloadLoras(body.model, body.file ?? ""),
  }), ADMIN),
  get(/^\/api\/loras\/site\/downloads$/, () => downloadStates(), ADMIN),
];
