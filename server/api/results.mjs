import { readJsonBody, replyJson } from "../core/http.mjs";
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
  writeResultImage,
} from "../results/index.mjs";

export const routes = [
  {
    method: "GET",
    pattern: /^\/api\/results$/,
    handle: (match, request, url) => listResults({
      limit: url.searchParams.get("limit") ?? "60",
      offset: url.searchParams.get("offset") ?? "0",
      q: url.searchParams.get("q") ?? "",
      favorite: url.searchParams.get("favorite") === "true",
      scope: url.searchParams.get("scope") === "private" ? "private" : "public",
      content: ["all", "sfw", "nsfw"].includes(url.searchParams.get("content"))
        ? url.searchParams.get("content")
        : "all",
      media: ["all", "image", "video"].includes(url.searchParams.get("media"))
        ? url.searchParams.get("media")
        : "all",
      channel: url.searchParams.get("channel") ?? "all",
      sort: ["newest", "oldest", "duration", "resolution"].includes(url.searchParams.get("sort"))
        ? url.searchParams.get("sort")
        : "newest",
    }),
  },
  {
    method: "GET",
    pattern: /^\/api\/results\/([^/]+)\/video\/(\d+)$/,
    handle: async (match, request, url, response) => {
      const video = await getResultVideo(match[1], match[2]);
      if (video === null) {
        replyJson(response, 404, { error: "生成结果视频不存在" });
        return undefined;
      }
      writeResultImage(response, video);
      return undefined;
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/results\/([^/]+)\/image\/(\d+)$/,
    handle: async (match, request, url, response) => {
      const image = await getResultImage(match[1], match[2]);
      if (image === null) {
        replyJson(response, 404, { error: "生成结果图片不存在" });
        return undefined;
      }
      writeResultImage(response, image);
      return undefined;
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/results\/([^/]+)$/,
    handle: async (match, request, url, response) => {
      const result = await getResult(match[1]);
      if (result === null) {
        replyJson(response, 404, { error: "生成结果不存在" });
        return undefined;
      }
      return result;
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/results\/([^/]+)\/flags$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return setResultFlags(match[1], {
        nsfw: typeof body.nsfw === "boolean" ? body.nsfw : undefined,
        private: typeof body.private === "boolean" ? body.private : undefined,
      });
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/results\/([^/]+)\/reclassify$/,
    handle: (match) => reclassifyResult(match[1]),
  },
  {
    method: "POST",
    pattern: /^\/api\/results\/([^/]+)\/favorite$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return setFavorite(match[1], body.favorite === true);
    },
  },
  {
    method: "POST",
    pattern: /^\/api\/results\/([^/]+)\/delete$/,
    handle: (match) => deleteResult(match[1]),
  },
  {
    method: "POST",
    pattern: /^\/api\/results\/clear$/,
    handle: async (match, request) => {
      const body = await readJsonBody(request);
      return { removed: await clearResults(body.scope === "private" ? "private" : "public") };
    },
  },
];
