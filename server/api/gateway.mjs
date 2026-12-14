import { createGatewayKey, deleteGatewayKey, rotateGatewayKey } from "../gateway/keys.mjs";
import { gatewayView } from "../gateway/routes.mjs";
import { get, postJson } from "./define.mjs";

export const routes = [
  get(/^\/api\/gateway$/, () => gatewayView()),
  postJson(/^\/api\/gateway\/key$/, (body) => createGatewayKey(body.name)),
  postJson(/^\/api\/gateway\/key\/delete$/, (body) => deleteGatewayKey(body.id)),
  postJson(/^\/api\/gateway\/key\/rotate$/, (body) => rotateGatewayKey(body.id)),
];
