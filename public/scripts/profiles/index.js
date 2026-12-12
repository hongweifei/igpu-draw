// 用户与环境：读取当前范围，切换、创建用户和环境。
//
// 切换会写入服务端 Cookie 并重新加载页面，让模型目录、内容库与本地设置
// 全部按新范围重新初始化。

import { getJson, postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { create, makeButton } from "../core/ui.js";

const toggle = document.getElementById("profileToggle");
const popover = document.getElementById("profilePopover");
const userName = document.getElementById("profileUserName");
const environmentName = document.getElementById("profileEnvironmentName");
let view = null;
let busy = false;

function profileStatus(text) {
  const status = popover.querySelector(".profile-status");
  if (status !== null) {
    status.textContent = text;
  }
}

function close() {
  popover.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
}

function activeUser() {
  return view?.users.find((user) => user.id === view.active.userId) ?? null;
}

function updateLabels() {
  const user = activeUser();
  const environment = user?.environments.find((entry) => entry.id === view.active.environmentId);
  userName.textContent = user?.name ?? "未知用户";
  environmentName.textContent = environment?.name ?? "未知环境";
}

function field(label, control) {
  const wrapper = create("label", "field");
  wrapper.append(create("span", "field-label", label), control);
  return wrapper;
}

function selectControl(name, values, selected) {
  const select = create("select");
  select.name = name;
  for (const value of values) {
    const option = create("option", "", value.name);
    option.value = value.id;
    select.append(option);
  }
  select.value = selected;
  return select;
}

function render() {
  popover.innerHTML = "";
  const head = create("div", "profile-popover-head");
  head.append(create("strong", "", "用户与环境"));
  head.append(makeButton("关闭", "ghost tiny", close));
  popover.append(head);

  const switchSection = create("div", "profile-section");
  switchSection.append(create("span", "profile-section-title", "切换内容范围"));
  const userSelect = selectControl("userId", view.users, view.active.userId);
  const current = activeUser();
  const environmentSelect = selectControl(
    "environmentId",
    current?.environments ?? [],
    view.active.environmentId,
  );
  switchSection.append(field("用户", userSelect), field("环境", environmentSelect));
  const switchActions = create("div", "profile-section-actions");
  const switchButton = makeButton("切换", "primary small", async () => {
    if (busy) {
      return;
    }
    busy = true;
    switchButton.disabled = true;
    try {
      await postJson("/api/profiles/select", {
        userId: userSelect.value,
        environmentId: environmentSelect.value,
      });
      window.location.reload();
    } catch (error) {
      profileStatus(`切换失败：${error.message}`);
      switchButton.disabled = false;
      busy = false;
    }
  });
  switchActions.append(switchButton);
  switchSection.append(switchActions);
  popover.append(switchSection);

  userSelect.addEventListener("change", () => {
    const selected = view.users.find((user) => user.id === userSelect.value);
    environmentSelect.innerHTML = "";
    for (const environment of selected?.environments ?? []) {
      const option = create("option", "", environment.name);
      option.value = environment.id;
      environmentSelect.append(option);
    }
  });

  const userSection = create("div", "profile-section");
  userSection.append(create("span", "profile-section-title", "新建用户"));
  const userInput = create("input");
  userInput.type = "text";
  userInput.placeholder = "用户名称";
  userInput.maxLength = 40;
  userSection.append(field("名称", userInput));
  const userActions = create("div", "profile-section-actions");
  const createUserButton = makeButton("新建用户", "ghost small", async () => {
    if (busy || userInput.value.trim() === "") {
      return;
    }
    busy = true;
    createUserButton.disabled = true;
    try {
      const result = await postJson("/api/profiles/users", { name: userInput.value.trim() });
      await postJson("/api/profiles/select", result.created);
      window.location.reload();
    } catch (error) {
      profileStatus(`新建用户失败：${error.message}`);
      createUserButton.disabled = false;
      busy = false;
    }
  });
  userActions.append(createUserButton);
  userSection.append(userActions);
  popover.append(userSection);

  const environmentSection = create("div", "profile-section");
  environmentSection.append(create("span", "profile-section-title", "在当前用户下新建环境"));
  const environmentInput = create("input");
  environmentInput.type = "text";
  environmentInput.placeholder = "环境名称";
  environmentInput.maxLength = 40;
  environmentSection.append(field("名称", environmentInput));
  const environmentActions = create("div", "profile-section-actions");
  const createEnvironmentButton = makeButton("新建环境", "ghost small", async () => {
    if (busy || environmentInput.value.trim() === "") {
      return;
    }
    busy = true;
    createEnvironmentButton.disabled = true;
    try {
      const result = await postJson("/api/profiles/environments", {
        userId: userSelect.value,
        name: environmentInput.value.trim(),
      });
      await postJson("/api/profiles/select", result.created);
      window.location.reload();
    } catch (error) {
      profileStatus(`新建环境失败：${error.message}`);
      createEnvironmentButton.disabled = false;
      busy = false;
    }
  });
  environmentActions.append(createEnvironmentButton);
  environmentSection.append(environmentActions);
  popover.append(environmentSection);

  const status = create("p", "profile-status", "");
  popover.append(status);
}

async function refresh() {
  try {
    view = await getJson("/api/profiles");
    updateLabels();
    if (!popover.hidden) {
      render();
    }
  } catch (error) {
    setStatus("用户信息读取失败", error.message);
  }
}

function open() {
  popover.hidden = false;
  toggle.setAttribute("aria-expanded", "true");
  if (view === null) {
    void refresh();
  } else {
    render();
  }
}

export function startProfiles() {
  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    if (popover.hidden) {
      open();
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
  void refresh();
}
