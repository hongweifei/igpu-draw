// LoRA 站点的会话令牌与偏好控件绑定。
import { el } from "../../core/dom.js";
import { createSitePreferences } from "../preferences.js";
import { previewMode, setPreviewMode } from "./state.js";

const CONTENT_KEY = "igpu-draw-civitai-content";

export const {
  clearToken,
  restorePreferences,
  restoreToken,
  saveContent,
  saveMirror,
  savePreviewMode,
  saveProxy,
  saveToken,
  token,
  toggleToken,
} = createSitePreferences({
  tokenInput: el.loraSiteToken,
  tokenToggle: el.loraSiteTokenToggle,
  mirror: el.loraSiteMirror,
  proxy: el.loraSiteProxy,
  content: el.loraSiteContent,
  contentKey: CONTENT_KEY,
  preview: el.loraSitePreview,
  getPreviewMode: () => previewMode,
  setPreviewMode,
  resetTokenVisibilityOnClear: true,
});
