import { runtimeStatus } from "../backends/status.mjs";
import { bearerToken } from "../core/http.mjs";
import { attachModelFile } from "../models/attach.mjs";
import { customPresets, deleteCustomPreset, saveCustomPreset } from "../models/custom/index.mjs";
import { comfyuiCompanions } from "../models/comfyui/companions.mjs";
import {
  setExtensionAttention,
  startExtensionInstall,
  startExtensionModel,
} from "../models/comfyui/extensions/index.mjs";
import { comfyuiExtensionsStatus } from "../models/comfyui/extensions/status.mjs";
import { installComfyuiModel } from "../models/comfyui/install.mjs";
import { comfyuiModelView } from "../models/comfyui/view.mjs";
import { nunchakuStatus, startNunchakuInstall } from "../models/comfyui/nunchaku.mjs";
import { importUpload } from "../models/import-upload.mjs";
import {
  importModelFromPath,
  installCustomModel,
  installKnownModel,
  installRepositoryModel,
} from "../models/install.mjs";
import { deleteModel, modelFilesView, modelView, openModelRoot } from "../models/inventory.mjs";
import { deleteOpenvinoModel, installOpenvinoModel } from "../models/openvino-install.mjs";
import { enqueueOpenvinoConversion } from "../models/openvino-convert.mjs";
import {
  cancelRyzenAiInstall,
  deleteRyzenAiModel,
  installRyzenAiModel,
  openRyzenAiModelDirectory,
  ryzenAiModelView,
} from "../models/ryzenai.mjs";
import { modelDetail, modelSiteDownloads, searchModels, startModelDownload } from "../models/site.mjs";
import { enqueueThenoiseRecipeSync } from "../models/thenoise-recipes.mjs";
import { get, post, postJson } from "./define.mjs";

const ADMIN = { admin: true };

export const routes = [
  get(/^\/api\/models$/, async (match, request, url) => {
    const [view, runtime] = await Promise.all([
      modelView({ refresh: url.searchParams.get("refresh") === "1" }),
      runtimeStatus(),
    ]);
    return {
      ...view,
      ryzenai: ryzenAiModelView(),
      loaded: runtime.loaded,
      engines: runtime.engines,
    };
  }),
  get(/^\/api\/models\/comfyui$/, () => comfyuiModelView()),
  get(/^\/api\/models\/comfyui\/companions$/, (match, request, url) => comfyuiCompanions(
    url.searchParams.get("path") ?? "",
  )),
  postJson(/^\/api\/models\/comfyui\/install$/, (body) => installComfyuiModel(body), ADMIN),
  get(/^\/api\/models\/comfyui\/nunchaku$/, () => nunchakuStatus()),
  postJson(/^\/api\/models\/comfyui\/nunchaku\/install$/, () => startNunchakuInstall(), ADMIN),
  get(/^\/api\/models\/comfyui\/extensions$/, () => comfyuiExtensionsStatus()),
  postJson(/^\/api\/models\/comfyui\/extensions\/install$/, (body) => startExtensionInstall(body), ADMIN),
  postJson(/^\/api\/models\/comfyui\/extensions\/attention$/, (body) => setExtensionAttention(body), ADMIN),
  postJson(/^\/api\/models\/comfyui\/extensions\/model$/, (body) => startExtensionModel(body), ADMIN),
  get(/^\/api\/models\/files$/, (match, request, url) => modelFilesView({
    rootId: url.searchParams.get("root") ?? "workbench",
    offset: url.searchParams.get("offset") ?? "0",
    limit: url.searchParams.get("limit") ?? "100",
    q: url.searchParams.get("q") ?? "",
    category: url.searchParams.get("category") ?? "",
    usage: url.searchParams.get("usage") !== "0",
  })),
  postJson(/^\/api\/models\/thenoise-recipes\/sync$/, () => enqueueThenoiseRecipeSync(), ADMIN),
  postJson(/^\/api\/models\/openvino\/install$/, (body) => installOpenvinoModel(body.id), ADMIN),
  postJson(/^\/api\/models\/openvino\/delete$/, (body) => deleteOpenvinoModel(body.id), ADMIN),
  postJson(/^\/api\/models\/openvino\/convert$/, (body) => enqueueOpenvinoConversion(body), ADMIN),
  get(/^\/api\/models\/ryzenai$/, () => ryzenAiModelView()),
  postJson(/^\/api\/models\/ryzenai\/install$/, (body) => installRyzenAiModel(body.id, body.repair === true), ADMIN),
  postJson(/^\/api\/models\/ryzenai\/open$/, (body) => openRyzenAiModelDirectory(body.id), ADMIN),
  postJson(/^\/api\/models\/ryzenai\/cancel$/, (body) => cancelRyzenAiInstall(body.id), ADMIN),
  postJson(/^\/api\/models\/ryzenai\/delete$/, (body) => deleteRyzenAiModel(body.id), ADMIN),
  get(/^\/api\/models\/custom$/, () => ({ items: customPresets() })),
  postJson(/^\/api\/models\/custom\/save$/, (body) => saveCustomPreset(body)),
  postJson(/^\/api\/models\/custom\/delete$/, (body) => deleteCustomPreset(body.id)),
  get(/^\/api\/models\/site\/search$/, (match, request, url) =>
    searchModels(Object.fromEntries(url.searchParams), bearerToken(request))),
  get(/^\/api\/models\/site\/detail$/, (match, request, url) => modelDetail(
    url.searchParams.get("id"),
    bearerToken(request),
    Object.fromEntries(url.searchParams),
  )),
  postJson(/^\/api\/models\/site\/download$/, (body) => startModelDownload(body), ADMIN),
  get(/^\/api\/models\/site\/downloads$/, () => modelSiteDownloads(), ADMIN),
  postJson(/^\/api\/models\/import$/, (body) => importModelFromPath(body)),
  post(/^\/api\/models\/import-upload$/, (match, request, url) => importUpload(request, url.searchParams)),
  postJson(/^\/api\/models\/attach$/, (body) => attachModelFile(body)),
  postJson(/^\/api\/models\/install$/, (body) => {
    if (body.id !== undefined) {
      return installKnownModel(body.id, body.root);
    }
    return body.repo === undefined ? installCustomModel(body) : installRepositoryModel(body);
  }, ADMIN),
  postJson(/^\/api\/models\/delete$/, (body) => deleteModel(body.root, body.path), ADMIN),
  postJson(/^\/api\/models\/open$/, (body) => openModelRoot(body.root), ADMIN),
];
