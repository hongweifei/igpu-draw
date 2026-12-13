import { createGatewayKey, deleteGatewayKey } from "../gateway/keys.mjs";
import { gatewayView, saveGateway } from "../gateway/config.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/gateway$/, () => gatewayView()),
  postJson(/^\/api\/gateway\/save$/, (body) => saveGateway(body)),
  postJson(/^\/api\/gateway\/key$/, (body) => createGatewayKey(body.name)),
  postJson(/^\/api\/gateway\/key\/delete$/, (body) => deleteGatewayKey(body.id)),
];
