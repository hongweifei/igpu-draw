import { replyJson } from "../core/http.mjs";
import { currentScope } from "../core/scopes.mjs";
import { writeResultImage } from "../results/media.mjs";
import {
  clearResults,
  deleteResult,
  getResult,
  getResultImage,
  getResultVideo,
  listResults,
  reclassifyResult,
  setFavorite,
  setResultFlags,
} from "../results/index.mjs";
import { get, post, postJson } from "./define.mjs";

function listQuery(url) {
  const content = url.searchParams.get("content");
  const media = url.searchParams.get("media");
  const sort = url.searchParams.get("sort");
  return {
    limit: url.searchParams.get("limit") ?? "60",
    offset: url.searchParams.get("offset") ?? "0",
    q: url.searchParams.get("q") ?? "",
    favorite: url.searchParams.get("favorite") === "true",
    scope: url.searchParams.get("scope") === "private" ? "private" : "public",
    content: ["all", "sfw", "nsfw"].includes(content) ? content : "all",
    media: ["all", "image", "video"].includes(media) ? media : "all",
    channel: url.searchParams.get("channel") ?? "all",
    sort: ["newest", "oldest", "duration", "resolution"].includes(sort) ? sort : "newest",
    from: url.searchParams.get("from") ?? "",
    to: url.searchParams.get("to") ?? "",
  };
}

export const routes = [
  get(/^\/api\/results$/, (match, request, url) => listResults(listQuery(url))),
  get(/^\/api\/results\/([^/]+)\/video\/(\d+)$/, async (match, request, url, response) => {
    const video = await getResultVideo(match[1], match[2]);
    if (video === null) {
      replyJson(response, 404, { error: "生成结果视频不存在" });
      return undefined;
    }
    writeResultImage(response, video, {
      download: url.searchParams.get("download") === "1",
      request,
    });
    return undefined;
  }),
  get(/^\/api\/results\/([^/]+)\/image\/(\d+)$/, async (match, request, url, response) => {
    const image = await getResultImage(match[1], match[2]);
    if (image === null) {
      replyJson(response, 404, { error: "生成结果图片不存在" });
      return undefined;
    }
    writeResultImage(response, image, {
      download: url.searchParams.get("download") === "1",
      request,
    });
    return undefined;
  }),
  get(/^\/api\/results\/([^/]+)$/, async (match, request, url, response) => {
    const result = await getResult(match[1]);
    if (result === null) {
      replyJson(response, 404, { error: "生成结果不存在" });
      return undefined;
    }
    return result;
  }),
  postJson(/^\/api\/results\/([^/]+)\/flags$/, (body, { match }) => setResultFlags(match[1], {
    nsfw: typeof body.nsfw === "boolean" ? body.nsfw : undefined,
    private: typeof body.private === "boolean" ? body.private : undefined,
  })),
  post(/^\/api\/results\/([^/]+)\/reclassify$/, (match) => reclassifyResult(match[1])),
  postJson(/^\/api\/results\/([^/]+)\/favorite$/, (body, { match }) => setFavorite(match[1], body.favorite === true)),
  post(/^\/api\/results\/([^/]+)\/delete$/, (match) => deleteResult(match[1], currentScope())),
  postJson(/^\/api\/results\/clear$/, async (body) => ({
    removed: await clearResults(
      body.scope === "private" ? "private" : "public",
    ),
  })),
];
