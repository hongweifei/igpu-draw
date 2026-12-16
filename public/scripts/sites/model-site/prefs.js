// 模型站点的会话令牌与偏好控件绑定。
import { el } from "../../core/dom.js";
import { createSitePreferences } from "../preferences.js";
import { previewMode, setPreviewMode } from "./state.js";

const CONTENT_KEY = "igpu-draw-model-site-content";

export const {
  authHeaders,
  clearToken,
  restorePreferences,
  saveContent,
  saveMirror,
  savePreviewMode,
  saveProxy,
  saveToken,
  token,
  toggleToken,
} = createSitePreferences({
  tokenInput: el.modelSiteToken,
  tokenToggle: el.modelSiteTokenToggle,
  mirror: el.modelSiteMirror,
  proxy: el.modelSiteProxy,
  content: el.modelSiteContent,
  contentKey: CONTENT_KEY,
  preview: el.modelSitePreview,
  getPreviewMode: () => previewMode,
  setPreviewMode,
});
