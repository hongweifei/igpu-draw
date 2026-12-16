// 结果画廊的私密空间：PIN 校验、进入/退出与范围切换。

import { el } from "../core/dom.js";
import { state } from "../core/store.js";
import { gallery, setSelectionMode } from "./gallery-state.js";
import {
  hasPrivatePin,
  privateUnlocked,
  setPrivatePin,
  setPrivateUnlocked,
  verifyPrivatePin,
} from "./privacy.js";

let reload = () => {};

function closePrivateModal() {
  el.privateOverlay.hidden = true;
  el.privateForm.reset();
  el.privateError.hidden = true;
  el.privateConfirmField.hidden = true;
}

function openPrivateModal() {
  const setup = !hasPrivatePin();
  el.privateTitle.textContent = setup ? "设置私密空间" : "进入私密空间";
  el.privateHint.textContent = setup
    ? "第一次使用需要设置一个 PIN。PIN 只保存在本浏览器。"
    : "输入 PIN 进入私密空间。离开后会重新锁定。";
  el.privateSubmit.textContent = setup ? "创建并进入" : "解锁";
  el.privateConfirmField.hidden = !setup;
  el.privateError.hidden = true;
  el.privateForm.reset();
  el.privateOverlay.hidden = false;
  el.privatePin.focus();
}

function setScope(next, options = {}) {
  gallery.scope = next === "private" ? "private" : "public";
  state.resultScope = gallery.scope;
  el.stageTitle.textContent = gallery.scope === "private" ? "私密空间" : state.view === "library" ? "内容库" : "生成结果";
  el.privateSpace.textContent = gallery.scope === "private" ? "退出私密" : "私密空间";
  el.privateSpace.setAttribute("aria-pressed", String(gallery.scope === "private"));
  setSelectionMode(false);
  if (options.reload !== false) {
    void reload();
  }
}

// 供助手导航使用：进入私密空间必须已经通过 PIN 解锁，绝不绕过本地锁。
export function applyLibraryScope(next, options = {}) {
  const scope = next === "private" ? "private" : "public";
  if (scope === "private" && gallery.scope !== "private" && !privateUnlocked()) {
    return false;
  }
  if (scope === "public" && gallery.scope === "private") {
    setPrivateUnlocked(false);
  }
  if (gallery.scope !== scope) {
    setScope(scope, options);
  }
  return true;
}

async function submitPrivateForm(event) {
  event.preventDefault();
  const pin = el.privatePin.value;
  const setup = !hasPrivatePin();
  try {
    if (setup) {
      if (pin.length < 4) {
        throw new Error("PIN 至少需要 4 位");
      }
      if (pin !== el.privateConfirm.value) {
        throw new Error("两次输入的 PIN 不一致");
      }
      await setPrivatePin(pin);
    } else if (!(await verifyPrivatePin(pin))) {
      throw new Error("PIN 不正确");
    }
    setPrivateUnlocked(true);
    closePrivateModal();
    setScope("private");
  } catch (error) {
    el.privateError.textContent = error.message;
    el.privateError.hidden = false;
    el.privatePin.select();
  }
}

function togglePrivateSpace() {
  if (gallery.scope === "private") {
    setPrivateUnlocked(false);
    setScope("public");
    return;
  }
  if (privateUnlocked()) {
    setScope("private");
    return;
  }
  openPrivateModal();
}

export function startPrivateSpace(onReload) {
  reload = onReload;
  el.privateSpace.addEventListener("click", togglePrivateSpace);
  el.privateForm.addEventListener("submit", (event) => {
    void submitPrivateForm(event);
  });
  el.privateCancel.addEventListener("click", closePrivateModal);
  el.privateClose.addEventListener("click", closePrivateModal);
  el.privateOverlay.addEventListener("click", (event) => {
    if (event.target === el.privateOverlay) {
      closePrivateModal();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !el.privateOverlay.hidden) {
      closePrivateModal();
    }
  });
}
