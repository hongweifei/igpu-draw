// 账号菜单：显示当前账号与角色，提供修改密码、成员管理与退出登录。

import { postJson } from "../core/api.js";
import { isAdmin } from "../core/session.js";
import { create, makeButton } from "../core/ui.js";
import { openSettings } from "../settings/index.js";

const toggle = document.getElementById("profileToggle");
const popover = document.getElementById("profilePopover");
const userName = document.getElementById("profileUserName");
const scopeName = document.getElementById("profileScopeName");
const mark = toggle.querySelector(".profile-mark");
let account = null;
let busy = false;

const ROLE_LABELS = {
  admin: "管理员",
  member: "成员",
};

function close() {
  popover.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
}

function statusLine() {
  return popover.querySelector(".profile-status");
}

function setStatus(text) {
  const status = statusLine();
  if (status !== null) {
    status.textContent = text;
  }
}

function passwordField(label, name, autocomplete) {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const input = create("input");
  input.type = "password";
  input.name = name;
  input.autocomplete = autocomplete;
  input.required = true;
  field.append(input);
  return field;
}

function passwordSection() {
  const section = create("form", "profile-section profile-password");
  section.append(create("span", "profile-section-title", "修改密码"));
  section.append(
    passwordField("当前密码", "currentPassword", "current-password"),
    passwordField("新密码", "password", "new-password"),
    passwordField("确认新密码", "confirm", "new-password"),
  );
  const actions = create("div", "profile-section-actions");
  const submit = create("button", "primary small", "更新密码");
  submit.type = "submit";
  actions.append(submit);
  section.append(actions);
  section.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (section.elements.password.value !== section.elements.confirm.value) {
      setStatus("两次输入的新密码不一致");
      return;
    }
    busy = true;
    submit.disabled = true;
    setStatus("正在更新密码");
    try {
      await postJson("/api/auth/password", {
        currentPassword: section.elements.currentPassword.value,
        password: section.elements.password.value,
      });
      section.reset();
      setStatus("密码已更新，其他设备的登录会话已失效");
    } catch (error) {
      setStatus(`密码更新失败：${error.message}`);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  });
  return section;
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
  name.append(create("span", `profile-role ${account.role}`, ROLE_LABELS[account.role] ?? account.role));
  name.append(create("span", "", "内容与配置按账号隔离"));
  section.append(name);
  const actions = create("div", "profile-section-actions");
  if (isAdmin()) {
    actions.append(makeButton("成员管理", "ghost small", () => {
      close();
      openSettings("members");
    }));
  }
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
      setStatus(`退出失败：${error.message}`);
    }
  });
  actions.append(logoutButton);
  section.append(actions);
  popover.append(section);
  popover.append(passwordSection());
  popover.append(create("p", "profile-status", ""));
}

export function startAccount(user) {
  account = user;
  userName.textContent = user.name;
  scopeName.textContent = ROLE_LABELS[user.role] ?? "成员";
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
  document.addEventListener("inspector-drawer-open", close);
}
