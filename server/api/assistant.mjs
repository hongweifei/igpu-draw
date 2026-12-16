import { streamDrawAssistant } from "../assistant/draw.mjs";
import { saveWebConfig, webConfigView } from "../assistant/web-config.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  postJson(/^\/api\/assistant\/draw\/stream$/, (body, { response }) => streamDrawAssistant(body, response)),
  get(/^\/api\/assistant\/web-config$/, () => webConfigView()),
  postJson(/^\/api\/assistant\/web-config$/, async (body) => {
    try {
      return await saveWebConfig(body);
    } catch (error) {
      error.status = error.status ?? 400;
      throw error;
    }
  }),
];
