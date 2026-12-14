// 成员管理：管理员创建账号、调整角色、停用账号、重置密码与删除账号。

import { getJson, postJson } from "../core/api.js";
import { create, makeButton } from "../core/ui.js";
import { currentUser, isAdmin } from "../core/session.js";
import { registerSettingsSection } from "../settings/index.js";

const body = document.getElementById("membersBody");
const status = document.getElementById("membersStatus");
let users = [];
let loading = false;

const ROLE_LABELS = {
  admin: "管理员",
  member: "成员",
};

function setStatus(text, detail = "") {
  status.textContent = detail === "" ? text : `${text} · ${detail}`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("zh-CN");
}

function field(label, control) {
  const wrapper = create("label", "member-field");
  wrapper.append(create("span", "field-label", label), control);
  return wrapper;
}

function input(type, name, placeholder = "", autocomplete = "off") {
  const node = create("input");
  node.type = type;
  node.name = name;
  node.placeholder = placeholder;
  node.autocomplete = autocomplete;
  node.required = true;
  return node;
}

function roleBadge(role) {
  return create("span", `member-role ${role}`, ROLE_LABELS[role] ?? role);
}

function buildCreateForm() {
  const card = create("section", "member-create");
  card.append(create("h3", "", "创建账号"));
  card.append(create("p", "hint", "新账号拥有独立的内容库、工作流与配置。"));
  const form = create("form", "member-create-form");
  const name = input("text", "name", "账号名称", "username");
  const password = input("password", "password", "至少 6 位", "new-password");
  const role = create("select");
  role.name = "role";
  for (const value of ["member", "admin"]) {
    const option = create("option", "", ROLE_LABELS[value]);
    option.value = value;
    role.append(option);
  }
  form.append(
    field("账号名称", name),
    field("初始密码", password),
    field("角色", role),
  );
  const submit = create("button", "primary small", "创建账号");
  submit.type = "submit";
  form.append(submit);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    setStatus("正在创建账号");
    try {
      await postJson("/api/users/create", {
        name: name.value.trim(),
        password: password.value,
        role: role.value,
      });
      setStatus("账号已创建", name.value.trim());
      form.reset();
      await refresh();
    } catch (error) {
      setStatus("创建失败", error.message);
    } finally {
      submit.disabled = false;
    }
  });
  card.append(form);
  return card;
}

async function changeRole(user, select) {
  const previous = user.role;
  select.disabled = true;
  setStatus(`正在调整 ${user.name} 的角色`);
  try {
    const payload = await postJson("/api/users/role", { id: user.id, role: select.value });
    setStatus("角色已更新", `${payload.user.name} · ${ROLE_LABELS[payload.user.role]}`);
    await refresh();
  } catch (error) {
    select.value = previous;
    setStatus("角色更新失败", error.message);
  } finally {
    select.disabled = false;
  }
}

async function toggleDisabled(user, button) {
  const next = !user.disabled;
  const action = next ? "停用" : "启用";
  if (next && !window.confirm(`停用账号「${user.name}」？该账号的登录会话会立即失效。`)) {
    return;
  }
  button.disabled = true;
  setStatus(`正在${action}账号`, user.name);
  try {
    await postJson("/api/users/disabled", { id: user.id, disabled: next });
    setStatus(`账号已${action}`, user.name);
    await refresh();
  } catch (error) {
    button.disabled = false;
    setStatus(`${action}失败`, error.message);
  }
}

async function removeUser(user, button) {
  const confirmed = window.confirm(
    `删除账号「${user.name}」？\n\n该账号的内容库、工作流、在线模型、网关密钥与本地配置都会被删除。此操作无法撤销。`,
  );
  if (!confirmed) {
    return;
  }
  button.disabled = true;
  setStatus("正在删除账号", user.name);
  try {
    await postJson("/api/users/delete", { id: user.id });
    setStatus("账号已删除", user.name);
    await refresh();
  } catch (error) {
    button.disabled = false;
    setStatus("删除失败", error.message);
  }
}

function resetPasswordForm(user) {
  const form = create("form", "member-reset");
  const password = input("password", "password", "新密码，至少 6 位", "new-password");
  const confirm = input("password", "confirm", "再次输入新密码", "new-password");
  const submit = create("button", "primary tiny", "确认重置");
  submit.type = "submit";
  const cancel = makeButton("取消", "ghost tiny", () => form.remove());
  const actions = create("div", "member-reset-actions");
  actions.append(cancel, submit);
  form.append(field("新密码", password), field("确认密码", confirm), actions);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (password.value !== confirm.value) {
      setStatus("两次输入的密码不一致", user.name);
      return;
    }
    submit.disabled = true;
    setStatus("正在重置密码", user.name);
    try {
      await postJson("/api/users/password", { id: user.id, password: password.value });
      form.remove();
      setStatus("密码已重置", `${user.name} 的登录会话已失效`);
    } catch (error) {
      submit.disabled = false;
      setStatus("密码重置失败", error.message);
    }
  });
  return form;
}

function buildUserCard(user) {
  const card = create("article", "member-card");
  if (user.disabled) {
    card.classList.add("disabled");
  }
  const head = create("div", "member-card-head");
  const identity = create("div", "member-identity");
  identity.append(create("strong", "", user.name), roleBadge(user.role));
  if (user.self) {
    identity.append(create("span", "member-self", "当前账号"));
  }
  head.append(identity);
  const state = create("span", `member-state ${user.disabled ? "disabled" : "active"}`, user.disabled ? "已停用" : "正常");
  head.append(state);
  card.append(head);

  const meta = [
    formatDate(user.createdAt) === "" ? "" : `创建于 ${formatDate(user.createdAt)}`,
    `内容 ${user.results}`,
    `活动会话 ${user.sessions}`,
  ].filter((value) => value !== "");
  card.append(create("p", "member-meta", meta.join(" · ")));

  const actions = create("div", "member-actions");
  if (!user.self) {
    const select = create("select");
    select.className = "member-role-select";
    select.setAttribute("aria-label", `调整 ${user.name} 的角色`);
    for (const value of ["member", "admin"]) {
      const option = create("option", "", ROLE_LABELS[value]);
      option.value = value;
      select.append(option);
    }
    select.value = user.role;
    select.addEventListener("change", () => void changeRole(user, select));
    actions.append(select);
  }

  if (!user.self) {
    const reset = makeButton("重置密码", "ghost tiny", () => {
      const existing = card.querySelector(".member-reset");
      if (existing !== null) {
        existing.remove();
        return;
      }
      card.append(resetPasswordForm(user));
    });
    actions.append(reset);

    const toggle = makeButton(user.disabled ? "启用" : "停用", "ghost tiny", () => {
      void toggleDisabled(user, toggle);
    });
    actions.append(toggle);
    const remove = makeButton("删除", "ghost tiny danger-text", () => {
      void removeUser(user, remove);
    });
    actions.append(remove);
  }
  card.append(actions);
  return card;
}

function render() {
  body.innerHTML = "";
  if (isAdmin()) {
    body.append(buildCreateForm());
  }
  const list = create("section", "member-list");
  const head = create("div", "member-list-head");
  head.append(create("h3", "", "成员"), create("span", "counter", String(users.length)));
  list.append(head);
  const currentId = currentUser()?.id;
  for (const user of users) {
    user.self = user.id === currentId;
    list.append(buildUserCard(user));
  }
  body.append(list);
}

async function refresh() {
  if (loading) {
    return;
  }
  loading = true;
  setStatus("正在读取成员");
  try {
    const payload = await getJson("/api/users");
    users = Array.isArray(payload.users) ? payload.users : [];
    render();
    setStatus(`共 ${users.length} 个账号`);
  } catch (error) {
    setStatus("成员读取失败", error.message);
  } finally {
    loading = false;
  }
}

export function startMembers() {
  if (!isAdmin() || body === null || status === null) {
    return;
  }
  document.getElementById("membersRefresh").addEventListener("click", () => void refresh());
  registerSettingsSection("members", () => void refresh());
}
