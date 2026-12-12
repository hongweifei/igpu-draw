import { channelLoras } from "../loras/index.mjs";
import { deleteLora, loraManagerView } from "../loras/manage.mjs";
import { downloadStates, searchLoras, startDownload } from "../loras/site.mjs";
import { downloadLoras } from "../loras/vigenflow-downloads.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/loras$/, (match, request, url) => channelLoras(
    url.searchParams.get("channel") ?? "comfyui",
    url.searchParams.get("model") ?? "",
  )),
  get(/^\/api\/loras\/manage$/, () => loraManagerView()),
  postJson(/^\/api\/loras\/delete$/, (body) => deleteLora(body.path)),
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
  })),
  postJson(/^\/api\/loras\/vigenflow\/download$/, async (body) => ({
    tasks: await downloadLoras(body.model, body.file ?? ""),
  })),
  get(/^\/api\/loras\/site\/downloads$/, () => downloadStates()),
];
