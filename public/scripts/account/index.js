// 账号菜单：显示当前账号并提供退出登录。

import { postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";

const toggle = document.getElementById("profileToggle");
const popover = document.getElementById("profilePopover");
const userName = document.getElementById("profileUserName");
const scopeName = document.getElementById("profileScopeName");
const mark = toggle.querySelector(".profile-mark");
let account = null;
let busy = false;

function close() {
  popover.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
}

function render() {
  popover.innerHTML = "";
  const head = create("div", "profile-popover-head");
  head.append(create("strong", "", "账号"));
  head.append(makeButton("关闭", "ghost tiny", close));
  popover.append(head);

  const section = create("div", "profile-section");
  section.append(create("span", "profile-section-title", "当前账号"));
  const name = create("div", "profile-account");
  name.append(create("strong", "", account.name));
  name.append(create("span", "", "密码保护，内容按账号隔离"));
  section.append(name);
  const actions = create("div", "profile-section-actions");
  const logoutButton = makeButton("退出登录", "ghost small", async () => {
    if (busy) {
      return;
    }
    busy = true;
    logoutButton.disabled = true;
    try {
      await postJson("/api/auth/logout", {});
      window.location.reload();
    } catch (error) {
      logoutButton.disabled = false;
      busy = false;
      const status = popover.querySelector(".profile-status");
      if (status !== null) {
        status.textContent = `退出失败：${error.message}`;
      }
    }
  });
  actions.append(logoutButton);
  section.append(actions);
  popover.append(section);
  popover.append(create("p", "profile-status", ""));
}

export function startAccount(user) {
  account = user;
  userName.textContent = user.name;
  scopeName.textContent = "个人空间";
  if (mark !== null) {
    mark.textContent = user.name.slice(0, 1).toUpperCase();
  }
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    if (popover.hidden) {
      popover.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      render();
    } else {
      close();
    }
  });
  document.addEventListener("click", (event) => {
    if (!popover.hidden && !popover.contains(event.target) && !toggle.contains(event.target)) {
      close();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !popover.hidden) {
      close();
    }
  });
}
