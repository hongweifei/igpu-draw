import { streamDrawAssistant } from "../assistant/draw.mjs";
import { postJson } from "./define.mjs";

export const routes = [
  postJson(/^\/api\/assistant\/draw\/stream$/, (body, { response }) => streamDrawAssistant(body, response)),
];
