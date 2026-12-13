// 登录、初始化与注册界面。认证成功会写入 Cookie 并重新加载应用。

import { getJson, postJson } from "../core/api.js";
import { activeScope } from "../core/scope.js";
import { create } from "../core/ui.js";

const overlay = document.getElementById("authOverlay");
const card = document.getElementById("authCard");
let status = null;

function field(label, name, type, autocomplete) {
  const wrapper = create("label", "auth-field");
  wrapper.append(create("span", "", label));
  const input = create("input");
  input.type = type;
  input.name = name;
  input.autocomplete = autocomplete;
  input.required = true;
  wrapper.append(input);
  return wrapper;
}

function brand() {
  const brand = create("div", "auth-brand");
  const mark = create("span", "auth-brand-mark", "D");
  const copy = create("div", "auth-brand-copy");
  copy.append(create("strong", "", "iGPU Draw"));
  copy.append(create("span", "", "LOCAL IMAGE GENERATION"));
  brand.append(mark, copy);
  return brand;
}

function showError(form, message) {
  const error = form.querySelector(".auth-error");
  if (error !== null) {
    error.textContent = message;
  }
}

function showAuth() {
  overlay.hidden = false;
  document.body.classList.add("auth-locked");
}

function hideAuth() {
  overlay.hidden = true;
  document.body.classList.remove("auth-locked");
}

function authForm({ title, subtitle, mode, submitLabel }) {
  card.innerHTML = "";
  const heading = create("h1", "", title);
  heading.id = "authTitle";
  card.append(brand(), heading, create("p", "auth-subtitle", subtitle));
  const form = create("form", "auth-form");
  if (mode === "login") {
    form.append(field("用户名", "name", "text", "username"));
    form.append(field("密码", "password", "password", "current-password"));
  } else {
    form.append(field("用户名", "name", "text", "username"));
    form.append(field("密码", "password", "password", "new-password"));
    form.append(field("确认密码", "confirm", "password", "new-password"));
  }
  const error = create("p", "auth-error", "");
  form.append(error);
  const actions = create("div", "auth-actions");
  const submit = create("button", "primary small", submitLabel);
  submit.type = "submit";
  actions.append(submit);
  if (mode === "login" && status.registrationAllowed) {
    const register = create("button", "auth-link", "创建新账号");
    register.type = "button";
    register.addEventListener("click", () => authForm({
      title: "创建账号",
      subtitle: "新账号拥有独立的内容库、工作流与设置。",
      mode: "register",
      submitLabel: "创建并登录",
    }));
    actions.append(register);
  } else if (mode === "register") {
    const login = create("button", "auth-link", "返回登录");
    login.type = "button";
    login.addEventListener("click", () => authForm({
      title: "登录",
      subtitle: "登录后继续使用你的内容库、工作流与设置。",
      mode: "login",
      submitLabel: "登录",
    }));
    actions.append(login);
  }
  form.append(actions);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (mode !== "login" && form.elements.password.value !== form.elements.confirm.value) {
      showError(form, "两次输入的密码不一致");
      return;
    }
    submit.disabled = true;
    error.textContent = "";
    try {
      await postJson(`/api/auth/${mode === "login" ? "login" : mode === "register" ? "register" : "setup"}`, {
        name: form.elements.name.value.trim(),
        password: form.elements.password.value,
      });
      window.location.reload();
    } catch (caught) {
      showError(form, caught.message);
      submit.disabled = false;
    }
  });
  card.append(form);
  requestAnimationFrame(() => form.querySelector("input")?.focus());
}

export async function startAuth() {
  try {
    status = await getJson("/api/auth/me");
  } catch (error) {
    showAuth();
    card.innerHTML = "";
    card.append(brand(), create("h1", "", "无法连接服务"), create("p", "auth-subtitle", error.message));
    return null;
  }
  if (status.authenticated) {
    if (typeof status.scope === "string" && activeScope() !== status.scope) {
      document.cookie = `igpu_scope=${encodeURIComponent(status.scope)}; Path=/; SameSite=Lax`;
      if (sessionStorage.getItem("igpu-scope-sync") !== status.scope) {
        sessionStorage.setItem("igpu-scope-sync", status.scope);
        window.location.reload();
        return null;
      }
    }
    sessionStorage.removeItem("igpu-scope-sync");
    hideAuth();
    return status;
  }
  showAuth();
  if (status.setupRequired) {
    authForm({
      title: "初始化首个账号",
      subtitle: "这是首次启用账号认证。设置密码后，当前本地内容会保留给这个账号。",
      mode: "setup",
      submitLabel: "创建账号",
    });
  } else {
    authForm({
      title: "登录",
      subtitle: "登录后继续使用你的内容库、工作流与设置。",
      mode: "login",
      submitLabel: "登录",
    });
  }
  return null;
}
